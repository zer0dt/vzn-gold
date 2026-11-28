/* eslint-disable @typescript-eslint/no-non-null-assertion */

import {
    assert,
    bsv,
    ByteString,
    ContractTransaction,
    hash256,
    int2ByteString,
    len,
    method,
    MethodCallOptions,
    prop,
    PubKeyHash,
    SigHash,
    slice,
    SmartContract,
    toByteString,
    Utils,
} from 'scrypt-ts'

// LockLikeMintBRC162Parallel
// - LockLikeMintBSV21Parallel with BRC-162 binary token outputs instead of
//   BSV-21 JSON inscriptions, so wallets can prove every reward offline
//   (BRC-176) back to the deploy.
// - The minter does not hold the deploy. A P2PKH deploy output (where the
//   issuer's Sigma can live) is spent into the first minter, whose prefix
//   already names the token id. Every minter and reward output starts with
//
//     <"BSV21"> <36-byte token id> OP_2DROP <amount> OP_0 OP_2DROP <rest>
//
//   and the amounts of a mint's outputs sum to the minter it spends.
export class LockLikeMintBRC162Parallel extends SmartContract {
    // Deploy outpoint on the BRC-162 wire: internal-order txid ‖ uint32 LE vout.
    @prop()
    readonly id: ByteString

    // Remaining token supply for this branch.
    @prop(true)
    supply: bigint

    @prop()
    readonly sats: bigint

    @prop()
    readonly blocks: bigint

    @prop()
    readonly lim: bigint

    @prop()
    readonly splitThreshold: bigint

    @prop(true)
    lastHeight: bigint

    @prop()
    readonly feeOutput: ByteString

    constructor(
        id: ByteString,
        supply: bigint,
        sats: bigint,
        blocks: bigint,
        lim: bigint,
        splitThreshold: bigint,
        lastHeight: bigint,
        feeOutput: ByteString
    ) {
        super(...arguments)
        assert(len(id) == BigInt(36), 'token id must be a 36-byte outpoint')
        assert(supply > BigInt(0), 'supply must be positive')
        assert(
            supply <= BigInt("18446744073709551615"),
            'supply must fit BRC-162 (2^64-1)'
        )
        assert(lim > BigInt(0), 'reward limit must be positive')
        assert(
            lastHeight < BigInt(500000000),
            'startHeight must be less than 500000000'
        )
        this.id = id
        this.supply = supply
        this.sats = sats
        this.blocks = blocks
        this.lim = lim
        this.splitThreshold = splitThreshold
        this.lastHeight = lastHeight
        this.feeOutput = feeOutput
    }

    /**
     * Mint tokens by locking sats and posting a MAP like.
     *
     * Output order enforced on-chain:
     * - up to two successor minter outputs, each with a share of remaining supply
     * - lockup output
     * - MAP like output
     * - reward value output
     * - fixed service fee output
     * - BSV change output
     */
    @method(SigHash.ANYONECANPAY_ALL)
    public mint(
        lockPkh: PubKeyHash,
        rewardPkh: PubKeyHash,
        lockAmount: bigint,
        likedTxid: ByteString,
        appName: ByteString
    ) {
        assert(
            this.ctx.locktime >= this.lastHeight,
            `nLocktime cannot be in the past ${this.lastHeight} ${this.ctx.locktime}}`
        )
        assert(
            this.ctx.locktime + this.blocks < 9437183,
            `lock until height must be less than 9437183, ${this.ctx.locktime} ${this.blocks}}`
        )
        assert(this.ctx.sequence < 0xffffffff, `must use sequence < 0xffffffff`)

        // The spent minter's own prefix, which the state script still carries.
        const spentPrefix = LockLikeMintBRC162Parallel.tokenPrefix(
            this.id,
            this.supply
        )
        const spentPrefixLen = len(spentPrefix)
        assert(
            slice(this.ctx.utxo.script, BigInt(0), spentPrefixLen) == spentPrefix,
            'minter must carry its BRC-162 prefix'
        )

        this.lastHeight = this.ctx.locktime
        assert(lockAmount >= this.sats, 'insufficient lock amount for reward')

        const reward = this.calculateReward(lockAmount)
        const remainingSupply = this.supply - reward

        let firstStateOutput = toByteString('')
        let secondStateOutput = toByteString('')
        if (remainingSupply > BigInt(0)) {
            let firstSupply = remainingSupply
            let secondSupply = BigInt(0)
            if (remainingSupply >= this.splitThreshold) {
                firstSupply =
                    LockLikeMintBRC162Parallel.firstBranchSupply(remainingSupply)
                secondSupply = remainingSupply - firstSupply
            }

            this.supply = firstSupply
            firstStateOutput = this.buildMinterOutput(spentPrefixLen)

            if (secondSupply > BigInt(0)) {
                this.supply = secondSupply
                secondStateOutput = this.buildMinterOutput(spentPrefixLen)
            }
        }

        const lockUntil = this.ctx.locktime + this.blocks
        const lockOutput = LockLikeMintBRC162Parallel.buildLockupOutput(
            lockPkh,
            lockAmount,
            lockUntil
        )

        const likeOutput = LockLikeMintBRC162Parallel.buildBsocialLikeOutput(
            appName,
            likedTxid
        )

        const rewardOutput = LockLikeMintBRC162Parallel.buildRewardOutput(
            rewardPkh,
            this.id,
            reward
        )

        const outputs: ByteString =
            firstStateOutput +
            secondStateOutput +
            lockOutput +
            likeOutput +
            rewardOutput +
            this.feeOutput +
            this.buildChangeOutput()

        assert(hash256(outputs) === this.ctx.hashOutputs, `invalid outputs hash`)
    }

    /** Successor minter carrying `this.supply`, re-prefixed for that amount. */
    @method()
    buildMinterOutput(spentPrefixLen: bigint): ByteString {
        const script =
            LockLikeMintBRC162Parallel.tokenPrefix(this.id, this.supply) +
            slice(this.getStateScript(), spentPrefixLen)
        return Utils.buildOutput(script, BigInt(1))
    }

    @method()
    static buildRewardOutput(
        rewardPkh: PubKeyHash,
        id: ByteString,
        amount: bigint
    ): ByteString {
        return Utils.buildOutput(
            LockLikeMintBRC162Parallel.tokenPrefix(id, amount) +
                Utils.buildPublicKeyHashScript(rewardPkh),
            BigInt(1)
        )
    }

    /** BRC-162 value prefix: `<"BSV21"> <id> OP_2DROP <amount> OP_0 OP_2DROP`. */
    @method()
    static tokenPrefix(id: ByteString, amount: bigint): ByteString {
        return (
            toByteString('054253563231') +
            LockLikeMintBRC162Parallel.pushData(id) +
            toByteString('6d') +
            LockLikeMintBRC162Parallel.pushAmount(amount) +
            toByteString('006d')
        )
    }

    /** Minimal script number push: OP_1..OP_16, else little-endian data. */
    @method()
    static pushAmount(amount: bigint): ByteString {
        assert(amount > BigInt(0), 'BRC-162 value amount must be positive')
        let out = toByteString('')
        if (amount <= BigInt(16)) {
            out = int2ByteString(amount + BigInt(80), BigInt(1))
        } else {
            out = LockLikeMintBRC162Parallel.pushData(int2ByteString(amount))
        }
        return out
    }

    @method()
    static firstBranchSupply(remainingSupply: bigint): bigint {
        return (remainingSupply + BigInt(1)) / BigInt(2)
    }

    @method()
    static buildBsocialLikeOutput(
        appName: ByteString,
        likedTxid: ByteString
    ): ByteString {
        const OP_FALSE_OP_RETURN = toByteString('006a')

        const mapPrefix = toByteString(
            '1PuQa7K62MiKCtssSLKy1kh56WWU7MtUR5',
            true
        )
        const kwSET = toByteString('SET', true)
        const kwApp = toByteString('app', true)
        const kwType = toByteString('type', true)
        const valLike = toByteString('like', true)
        const kwTx = toByteString('tx', true)

        const payload: ByteString =
            OP_FALSE_OP_RETURN +
            LockLikeMintBRC162Parallel.pushData(mapPrefix) +
            LockLikeMintBRC162Parallel.pushData(kwSET) +
            LockLikeMintBRC162Parallel.pushData(kwApp) +
            LockLikeMintBRC162Parallel.pushData(appName) +
            LockLikeMintBRC162Parallel.pushData(kwType) +
            LockLikeMintBRC162Parallel.pushData(valLike) +
            LockLikeMintBRC162Parallel.pushData(kwTx) +
            LockLikeMintBRC162Parallel.pushData(likedTxid)

        return Utils.buildOutput(payload, BigInt(0))
    }

    @method()
    static pushData(data: ByteString): ByteString {
        const dataLen: bigint = len(data)
        return int2ByteString(dataLen, BigInt(1)) + data
    }

    @method()
    calculateReward(lockAmount: bigint): bigint {
        let reward = BigInt(0)
        if (lockAmount >= this.sats) {
            reward = this.lim
        }
        if (this.supply < reward) {
            reward = this.supply
        }
        return reward
    }

    @method()
    static buildLockupOutput(
        lockPkh: PubKeyHash,
        lockAmount: bigint,
        lockUntil: bigint
    ): ByteString {
        const lockScript =
            toByteString(
                '2097dfd76851bf465e8f715593b217714858bbe9570ff3bd5e33840a34e20ff0262102ba79df5f8ae7604a9830f03c7933028186aede0675a16f025dc4f8be8eec0382201008ce7480da41702918d1ec8e6849ba32b4d65b1e40dc669c31a1e6306b266c0000'
            ) +
            toByteString('14') +
            lockPkh +
            toByteString('03') +
            int2ByteString(lockUntil, BigInt(3)) +
            toByteString(
                // Must match LockLikeMintBSV21.buildLockupOutput (canonical template / vzn-gold lockActions).
                '610079040065cd1d9f690079547a75537a537a537a5179537a75527a527a7575615579014161517957795779210ac407f0e4bd44bfc207355a778b046225a7068fc59ee7eda43ad905aadbffc800206c266b30e6a1319c66dc401e5bd6b432ba49688eecd118297041da8074ce081059795679615679aa0079610079517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e01007e81517a75615779567956795679567961537956795479577995939521414136d08c5ed2bf3ba048afe6dcaebafeffffffffffffffffffffffffffffff00517951796151795179970079009f63007952799367007968517a75517a75517a7561527a75517a517951795296a0630079527994527a75517a6853798277527982775379012080517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e01205279947f7754537993527993013051797e527e54797e58797e527e53797e52797e57797e0079517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a756100795779ac517a75517a75517a75517a75517a75517a75517a75517a75517a7561517a75517a756169557961007961007982775179517954947f75517958947f77517a75517a756161007901007e81517a7561517a7561040065cd1d9f6955796100796100798277517951790128947f755179012c947f77517a75517a756161007901007e81517a7561517a756105ffffffff009f69557961007961007982775179517954947f75517958947f77517a75517a756161007901007e81517a7561517a75615279a2695679a95179876957795779ac7777777777777777'
            )

        return Utils.buildOutput(lockScript, lockAmount)
    }

    /** `txid_vout` (display order) → the 36-byte id the prefix carries. */
    static tokenIdToWire(tokenId: string): ByteString {
        const m = /^([0-9a-f]{64})[._](\d+)$/i.exec(tokenId.trim())
        if (!m) throw new Error(`invalid token id ${tokenId}`)
        const vout = Buffer.alloc(4)
        vout.writeUInt32LE(Number(m[2]))
        return (
            Buffer.from(m[1], 'hex').reverse().toString('hex') +
            vout.toString('hex')
        ) as ByteString
    }

    /** Hex length of a leading BRC-162 prefix, or 0 when the script has none. */
    static prefixHexLength(scriptHex: string): number {
        const hex = scriptHex.toLowerCase()
        if (!hex.startsWith('054253563231')) return 0
        let at = 12
        const idPush = parseInt(hex.slice(at, at + 2), 16)
        at += idPush === 0 ? 2 : 2 + idPush * 2
        if (hex.slice(at, at + 2) !== '6d') return 0
        at += 2
        const amtOp = parseInt(hex.slice(at, at + 2), 16)
        at += amtOp >= 0x51 && amtOp <= 0x60 ? 2 : 2 + amtOp * 2
        const payloadOp = parseInt(hex.slice(at, at + 2), 16)
        if (payloadOp === 0) at += 2
        else if (payloadOp <= 0x4b) at += 2 + payloadOp * 2
        else if (payloadOp === 0x4c)
            at += 4 + parseInt(hex.slice(at + 2, at + 4), 16) * 2
        else return 0
        return hex.slice(at, at + 2) === '6d' ? at + 2 : 0
    }

    /** Locking script for a minter holding `supply` of `id`. */
    static minterScriptHex(
        instance: LockLikeMintBRC162Parallel,
        supply: bigint
    ): string {
        instance.supply = supply
        const raw = instance.lockingScript.toHex()
        const bare = raw.slice(LockLikeMintBRC162Parallel.prefixHexLength(raw))
        return (
            LockLikeMintBRC162Parallel.tokenPrefix(instance.id, supply) + bare
        )
    }

    /** Rebuild a minter from one of its UTXOs. */
    static fromMinterUtxo(utxo: {
        txId: string
        outputIndex: number
        script: string
        satoshis: number
    }): LockLikeMintBRC162Parallel {
        if (utxo.satoshis !== 1) throw new Error('minter UTXO must hold 1 sat')
        const cut = LockLikeMintBRC162Parallel.prefixHexLength(utxo.script)
        if (cut === 0) throw new Error('UTXO carries no BRC-162 prefix')
        const instance = LockLikeMintBRC162Parallel.fromLockingScript(
            utxo.script,
            {},
            bsv.Script.fromHex(utxo.script.slice(0, cut))
        ) as LockLikeMintBRC162Parallel
        instance.from = utxo
        return instance
    }

    /**
     * Off-chain tx builder for the parallel `mint` method.
     *
     * Mirrors the exact output order enforced by the contract:
     * successor minter A, successor minter B, lockup, like, reward, fee, change.
     */
    static async buildTxForMint(
        current: LockLikeMintBRC162Parallel,
        options: MethodCallOptions<LockLikeMintBRC162Parallel>,
        lockPkh: PubKeyHash,
        rewardPkh: PubKeyHash,
        lockAmount: bigint,
        likedTxid: ByteString,
        appName: ByteString
    ): Promise<ContractTransaction> {
        const defaultAddress = await current.signer.getDefaultAddress()
        const reward = current.calculateReward(lockAmount)
        const remainingSupply = current.supply - reward

        let firstSupply = BigInt(0)
        let secondSupply = BigInt(0)
        if (remainingSupply > BigInt(0)) {
            firstSupply = remainingSupply
            if (remainingSupply >= current.splitThreshold) {
                firstSupply =
                    LockLikeMintBRC162Parallel.firstBranchSupply(remainingSupply)
                secondSupply = remainingSupply - firstSupply
            }
        }

        const tx = new bsv.Transaction().addInput(current.buildContractInput())
        tx.inputs[0].sequenceNumber = options.sequence!
        tx.nLockTime = Number(options.lockTime!)

        for (const branchSupply of [firstSupply, secondSupply]) {
            if (branchSupply <= BigInt(0)) continue
            const next = current.next()
            next.lastHeight = BigInt(options.lockTime!)
            tx.addOutput(
                new bsv.Transaction.Output({
                    script: bsv.Script.fromHex(
                        LockLikeMintBRC162Parallel.minterScriptHex(
                            next,
                            branchSupply
                        )
                    ),
                    satoshis: 1,
                })
            )
        }

        const lockUntil = BigInt(options.lockTime!) + current.blocks
        const fixedOutputs = [
            LockLikeMintBRC162Parallel.buildLockupOutput(
                lockPkh,
                lockAmount,
                lockUntil
            ),
            LockLikeMintBRC162Parallel.buildBsocialLikeOutput(
                appName,
                likedTxid
            ),
            LockLikeMintBRC162Parallel.buildRewardOutput(
                rewardPkh,
                current.id,
                reward
            ),
            current.feeOutput,
        ]
        for (const output of fixedOutputs) {
            tx.addOutput(
                bsv.Transaction.Output.fromBufferReader(
                    new bsv.encoding.BufferReader(Buffer.from(output, 'hex'))
                )
            )
        }

        tx.change(options.changeAddress || defaultAddress)
        return { tx, atInputIndex: 0, nexts: [] }
    }
}
