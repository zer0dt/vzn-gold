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

// LockLikeMint1ColorParallelTiered
// - Parallel binary-tree Lock-Like-Mint contract using 1Color (BRC-162) binary
//   token outputs so wallets can prove every reward offline (BRC-176) back to
//   the deploy.
// - Supports 4 commitment lock tiers: 1,000 / 5,000 / 10,000 / 50,000 blocks.
//   Longer locks earn larger token rewards (configured per tier at deploy time)
//   for the locker, with flat (non-escalating) BSV fees paid to both the
//   platform and the content creator. Only the locker receives minted tokens.
// - Includes a permissionless `refresh()` method so idle branches can have
//   their `lastHeight` advanced to the current block height without minting,
//   closing the stale-branch `nLockTime` backdating shortcut.
// - The minter does not hold the deploy. A P2PKH deploy output (where the
//   issuer's Sigma can live) is spent into the first minter, whose prefix
//   already names the token id. Every minter and reward output starts with
//
//     <"BSV21"> <36-byte token id> OP_2DROP <amount> OP_0 OP_2DROP <rest>
//
//   and the amounts of a mint's (or refresh's) outputs sum to the minter it spends.
export class LockLikeMint1ColorParallelTiered extends SmartContract {
    @prop()
    static readonly TIER_1_BLOCKS: bigint = BigInt(1000)

    @prop()
    static readonly TIER_2_BLOCKS: bigint = BigInt(5000)

    @prop()
    static readonly TIER_3_BLOCKS: bigint = BigInt(10000)

    @prop()
    static readonly TIER_4_BLOCKS: bigint = BigInt(50000)

    // Max positive signed 3-byte Bitcoin Script integer (0x7fffff), required
    // because buildLockupOutput encodes lockUntil as a 3-byte push.
    @prop()
    static readonly MAX_LOCK_UNTIL_HEIGHT: bigint = BigInt(8388607)

    // Deploy outpoint on the 1Color (BRC-162) wire: internal-order txid ‖ uint32 LE vout.
    @prop()
    readonly id: ByteString

    // Remaining token supply for this branch.
    @prop(true)
    supply: bigint

    // Minimum satoshis locked to qualify for a mint.
    @prop()
    readonly sats: bigint

    // Token reward minted to the locker for each lock-duration tier.
    @prop()
    readonly tier1Lim: bigint

    @prop()
    readonly tier2Lim: bigint

    @prop()
    readonly tier3Lim: bigint

    @prop()
    readonly tier4Lim: bigint

    // When remainingSupply >= splitThreshold, the branch splits into two successors.
    @prop()
    readonly splitThreshold: bigint

    // Monotonic block height watermark for this branch.
    @prop(true)
    lastHeight: bigint

    // Flat (non-escalating) serialized BSV output paid to the platform on every mint.
    @prop()
    readonly platformFeeOutput: ByteString

    // Flat (non-escalating) BSV satoshi amount paid to `creatorPkh` on every mint.
    @prop()
    readonly creatorFeeSats: bigint

    constructor(
        id: ByteString,
        supply: bigint,
        sats: bigint,
        tier1Lim: bigint,
        tier2Lim: bigint,
        tier3Lim: bigint,
        tier4Lim: bigint,
        splitThreshold: bigint,
        lastHeight: bigint,
        platformFeeOutput: ByteString,
        creatorFeeSats: bigint
    ) {
        super(...arguments)
        assert(len(id) == BigInt(36), 'token id must be a 36-byte outpoint')
        assert(supply > BigInt(0), 'supply must be positive')
        assert(
            supply <=
                BigInt(4294967295) * BigInt(4294967296) + BigInt(4294967295),
            'supply must fit 1Color / BRC-162 (2^64-1)'
        )
        assert(sats > BigInt(0), 'minimum lock sats must be positive')
        assert(tier1Lim > BigInt(0), 'tier1 reward must be positive')
        assert(tier2Lim > BigInt(0), 'tier2 reward must be positive')
        assert(tier3Lim > BigInt(0), 'tier3 reward must be positive')
        assert(tier4Lim > BigInt(0), 'tier4 reward must be positive')
        assert(creatorFeeSats > BigInt(0), 'creator fee must be positive')
        assert(
            lastHeight < BigInt(500000000),
            'startHeight must be less than 500000000'
        )
        this.id = id
        this.supply = supply
        this.sats = sats
        this.tier1Lim = tier1Lim
        this.tier2Lim = tier2Lim
        this.tier3Lim = tier3Lim
        this.tier4Lim = tier4Lim
        this.splitThreshold = splitThreshold
        this.lastHeight = lastHeight
        this.platformFeeOutput = platformFeeOutput
        this.creatorFeeSats = creatorFeeSats
    }

    /**
     * Mint tokens to the locker by locking sats for one of the 4 block tiers
     * (1k, 5k, 10k, or 50k blocks) and posting a MAP like.
     *
     * Output order enforced on-chain:
     * - up to two successor minter outputs, each with a share of remaining supply
     * - lockup output (to `lockPkh` until `nLockTime + lockBlocks`)
     * - MAP like output
     * - locker 1Color token reward output (to `rewardPkh`)
     * - flat platform BSV fee output (`platformFeeOutput`)
     * - flat creator BSV fee output (`creatorFeeSats` to `creatorPkh`)
     * - BSV change output
     */
    @method(SigHash.ANYONECANPAY_ALL)
    public mint(
        lockPkh: PubKeyHash,
        rewardPkh: PubKeyHash,
        creatorPkh: PubKeyHash,
        lockAmount: bigint,
        lockBlocks: bigint,
        likedTxid: ByteString,
        appName: ByteString
    ) {
        assert(
            this.ctx.locktime >= this.lastHeight,
            `nLocktime cannot be in the past ${this.lastHeight} ${this.ctx.locktime}`
        )
        assert(this.ctx.sequence < 0xffffffff, `must use sequence < 0xffffffff`)
        assert(lockAmount >= this.sats, 'insufficient lock amount for reward')

        const reward = this.calculateReward(lockAmount, lockBlocks)
        assert(
            this.ctx.locktime + lockBlocks <=
                LockLikeMint1ColorParallelTiered.MAX_LOCK_UNTIL_HEIGHT,
            `lock until height exceeds 3-byte script int max`
        )

        // The spent minter's own prefix, which the state script still carries.
        const spentPrefix = LockLikeMint1ColorParallelTiered.tokenPrefix(
            this.id,
            this.supply
        )
        const spentPrefixLen = len(spentPrefix)
        assert(
            slice(this.ctx.utxo.script, BigInt(0), spentPrefixLen) ==
                spentPrefix,
            'minter must carry its 1Color prefix'
        )

        this.lastHeight = this.ctx.locktime
        const remainingSupply = this.supply - reward

        let firstStateOutput = toByteString('')
        let secondStateOutput = toByteString('')
        if (remainingSupply > BigInt(0)) {
            let firstSupply = remainingSupply
            let secondSupply = BigInt(0)
            if (remainingSupply >= this.splitThreshold) {
                firstSupply =
                    LockLikeMint1ColorParallelTiered.firstBranchSupply(
                        remainingSupply
                    )
                secondSupply = remainingSupply - firstSupply
            }

            this.supply = firstSupply
            firstStateOutput = this.buildMinterOutput(spentPrefixLen)

            if (secondSupply > BigInt(0)) {
                this.supply = secondSupply
                secondStateOutput = this.buildMinterOutput(spentPrefixLen)
            }
        }

        const lockUntil = this.ctx.locktime + lockBlocks
        const lockOutput = LockLikeMint1ColorParallelTiered.buildLockupOutput(
            lockPkh,
            lockAmount,
            lockUntil
        )

        const likeOutput =
            LockLikeMint1ColorParallelTiered.buildBsocialLikeOutput(
                appName,
                likedTxid
            )

        const rewardOutput = LockLikeMint1ColorParallelTiered.buildRewardOutput(
            rewardPkh,
            this.id,
            reward
        )

        const creatorFeeOutput = Utils.buildPublicKeyHashOutput(
            creatorPkh,
            this.creatorFeeSats
        )

        const outputs: ByteString =
            firstStateOutput +
            secondStateOutput +
            lockOutput +
            likeOutput +
            rewardOutput +
            this.platformFeeOutput +
            creatorFeeOutput +
            this.buildChangeOutput()

        assert(hash256(outputs) === this.ctx.hashOutputs, `invalid outputs hash`)
    }

    /**
     * Advance `lastHeight` on an idle minter branch without minting tokens.
     *
     * Permissionless (`ANYONECANPAY_ALL`): anyone (e.g. a keeper) can advance
     * `lastHeight` to the current chain tip so stale branches cannot be spent
     * with a backdated `nLockTime`. `sequence < 0xffffffff` activates Bitcoin's
     * `IsFinalTx` rule, preventing anyone from pushing `lastHeight` past tip.
     *
     * Output order enforced on-chain:
     * - refreshed minter output (same `supply`, updated `lastHeight`)
     * - BSV change output
     */
    @method(SigHash.ANYONECANPAY_ALL)
    public refresh() {
        assert(
            this.ctx.locktime > this.lastHeight,
            `nLocktime must advance past lastHeight ${this.lastHeight} ${this.ctx.locktime}`
        )
        assert(
            this.ctx.locktime + LockLikeMint1ColorParallelTiered.TIER_4_BLOCKS <=
                LockLikeMint1ColorParallelTiered.MAX_LOCK_UNTIL_HEIGHT,
            `lock until height exceeds 3-byte script int max`
        )
        assert(this.ctx.sequence < 0xffffffff, `must use sequence < 0xffffffff`)

        const spentPrefix = LockLikeMint1ColorParallelTiered.tokenPrefix(
            this.id,
            this.supply
        )
        const spentPrefixLen = len(spentPrefix)
        assert(
            slice(this.ctx.utxo.script, BigInt(0), spentPrefixLen) ==
                spentPrefix,
            'minter must carry its 1Color prefix'
        )

        this.lastHeight = this.ctx.locktime

        const refreshedStateOutput = this.buildMinterOutput(spentPrefixLen)
        const outputs: ByteString =
            refreshedStateOutput + this.buildChangeOutput()

        assert(hash256(outputs) === this.ctx.hashOutputs, `invalid outputs hash`)
    }

    /** Successor minter carrying `this.supply`, re-prefixed for that amount. */
    @method()
    buildMinterOutput(spentPrefixLen: bigint): ByteString {
        const script =
            LockLikeMint1ColorParallelTiered.tokenPrefix(this.id, this.supply) +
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
            LockLikeMint1ColorParallelTiered.tokenPrefix(id, amount) +
                Utils.buildPublicKeyHashScript(rewardPkh),
            BigInt(1)
        )
    }

    /** 1Color (BRC-162) value prefix: `<"BSV21"> <id> OP_2DROP <amount> OP_0 OP_2DROP`. */
    @method()
    static tokenPrefix(id: ByteString, amount: bigint): ByteString {
        return (
            toByteString('054253563231') +
            LockLikeMint1ColorParallelTiered.pushData(id) +
            toByteString('6d') +
            LockLikeMint1ColorParallelTiered.pushAmount(amount) +
            toByteString('006d')
        )
    }

    /** Minimal script number push: OP_1..OP_16, else little-endian data. */
    @method()
    static pushAmount(amount: bigint): ByteString {
        assert(amount > BigInt(0), '1Color value amount must be positive')
        let out = toByteString('')
        if (amount <= BigInt(16)) {
            out = int2ByteString(amount + BigInt(80), BigInt(1))
        } else {
            out = LockLikeMint1ColorParallelTiered.pushData(
                int2ByteString(amount)
            )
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
            LockLikeMint1ColorParallelTiered.pushData(mapPrefix) +
            LockLikeMint1ColorParallelTiered.pushData(kwSET) +
            LockLikeMint1ColorParallelTiered.pushData(kwApp) +
            LockLikeMint1ColorParallelTiered.pushData(appName) +
            LockLikeMint1ColorParallelTiered.pushData(kwType) +
            LockLikeMint1ColorParallelTiered.pushData(valLike) +
            LockLikeMint1ColorParallelTiered.pushData(kwTx) +
            LockLikeMint1ColorParallelTiered.pushData(likedTxid)

        return Utils.buildOutput(payload, BigInt(0))
    }

    @method()
    static pushData(data: ByteString): ByteString {
        const dataLen: bigint = len(data)
        return int2ByteString(dataLen, BigInt(1)) + data
    }

    /**
     * Resolve the locker's token reward for the chosen lock tier.
     * Reverts if `lockBlocks` is not one of the 4 allowed tiers (1k, 5k, 10k, 50k).
     */
    @method()
    calculateReward(lockAmount: bigint, lockBlocks: bigint): bigint {
        let reward = BigInt(0)
        if (lockAmount >= this.sats) {
            if (lockBlocks == LockLikeMint1ColorParallelTiered.TIER_1_BLOCKS) {
                reward = this.tier1Lim
            } else if (
                lockBlocks == LockLikeMint1ColorParallelTiered.TIER_2_BLOCKS
            ) {
                reward = this.tier2Lim
            } else if (
                lockBlocks == LockLikeMint1ColorParallelTiered.TIER_3_BLOCKS
            ) {
                reward = this.tier3Lim
            } else if (
                lockBlocks == LockLikeMint1ColorParallelTiered.TIER_4_BLOCKS
            ) {
                reward = this.tier4Lim
            }
        }
        assert(reward > BigInt(0), 'invalid lock tier blocks')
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
                '610079040065cd1d9f690079547a75537a537a537a5179537a75527a527a7575615579014161517957795779210ac407f0e4bd44bfc207355a778b046225a7068fc59ee7eda43ad905aadbffc800206c266b30e6a1319c66dc401e5bd6b432ba49688eecd118297041da8074ce081059795679615679aa0079610079517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e01007e81517a75615779567956795679567961537956795479577995939521414136d08c5ed2bf3ba048afe6dcaebafeffffffffffffffffffffffffffffff00517951796151795179970079009f63007952799367007968517a75517a75517a7561527a75517a517951795296a0630079527994527a75517a6853798277527982775379012080517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e01205279947f7754537993527993013051797e527e54797e58797e527e53797e52797e57797e0079517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a756100795779ac517a75517a75517a75517a75517a75517a75517a75517a75517a75517a7561517a75517a756169557961007961007982775179517954947f75517958947f77517a75517a756161007901007e81517a7561517a7561040065cd1d9f6955796100796100798277517951790128947f755179012c947f77517a75517a756161007901007e81517a7561517a756105ffffffff009f69557961007961007982775179517954947f75517958947f77517a75517a756161007901007e81517a7561517a75615279a2695679a95179876957795779ac7777777777777777'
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

    /** Hex length of a leading 1Color (BRC-162) prefix, or 0 when the script has none. */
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
        instance: LockLikeMint1ColorParallelTiered,
        supply: bigint
    ): string {
        instance.supply = supply
        const raw = instance.lockingScript.toHex()
        const bare = raw.slice(
            LockLikeMint1ColorParallelTiered.prefixHexLength(raw)
        )
        return (
            LockLikeMint1ColorParallelTiered.tokenPrefix(instance.id, supply) +
            bare
        )
    }

    /** Rebuild a minter from one of its UTXOs. */
    static fromMinterUtxo(utxo: {
        txId: string
        outputIndex: number
        script: string
        satoshis: number
    }): LockLikeMint1ColorParallelTiered {
        if (utxo.satoshis !== 1) throw new Error('minter UTXO must hold 1 sat')
        const cut = LockLikeMint1ColorParallelTiered.prefixHexLength(
            utxo.script
        )
        if (cut === 0) throw new Error('UTXO carries no 1Color prefix')
        const instance = LockLikeMint1ColorParallelTiered.fromLockingScript(
            utxo.script,
            {},
            bsv.Script.fromHex(utxo.script.slice(0, cut))
        ) as LockLikeMint1ColorParallelTiered
        instance.from = utxo
        return instance
    }

    /**
     * Off-chain tx builder for the parallel `mint` method.
     *
     * Mirrors the exact output order enforced by the contract:
     * successor minter A, successor minter B, lockup, like, reward,
     * platformFee, creatorFee, change.
     */
    static async buildTxForMint(
        current: LockLikeMint1ColorParallelTiered,
        options: MethodCallOptions<LockLikeMint1ColorParallelTiered>,
        lockPkh: PubKeyHash,
        rewardPkh: PubKeyHash,
        creatorPkh: PubKeyHash,
        lockAmount: bigint,
        lockBlocks: bigint,
        likedTxid: ByteString,
        appName: ByteString
    ): Promise<ContractTransaction> {
        const defaultAddress = await current.signer.getDefaultAddress()
        const reward = current.calculateReward(lockAmount, lockBlocks)
        const remainingSupply = current.supply - reward

        let firstSupply = BigInt(0)
        let secondSupply = BigInt(0)
        if (remainingSupply > BigInt(0)) {
            firstSupply = remainingSupply
            if (remainingSupply >= current.splitThreshold) {
                firstSupply =
                    LockLikeMint1ColorParallelTiered.firstBranchSupply(
                        remainingSupply
                    )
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
                        LockLikeMint1ColorParallelTiered.minterScriptHex(
                            next,
                            branchSupply
                        )
                    ),
                    satoshis: 1,
                })
            )
        }

        const lockUntil = BigInt(options.lockTime!) + lockBlocks
        const fixedOutputs = [
            LockLikeMint1ColorParallelTiered.buildLockupOutput(
                lockPkh,
                lockAmount,
                lockUntil
            ),
            LockLikeMint1ColorParallelTiered.buildBsocialLikeOutput(
                appName,
                likedTxid
            ),
            LockLikeMint1ColorParallelTiered.buildRewardOutput(
                rewardPkh,
                current.id,
                reward
            ),
            current.platformFeeOutput,
            Utils.buildPublicKeyHashOutput(creatorPkh, current.creatorFeeSats),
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

    /**
     * Off-chain tx builder for the permissionless `refresh` method.
     *
     * Mirrors the exact output order enforced by the contract:
     * refreshed minter (same supply, updated `lastHeight`), change.
     */
    static async buildTxForRefresh(
        current: LockLikeMint1ColorParallelTiered,
        options: MethodCallOptions<LockLikeMint1ColorParallelTiered>
    ): Promise<ContractTransaction> {
        const defaultAddress = await current.signer.getDefaultAddress()

        const tx = new bsv.Transaction().addInput(current.buildContractInput())
        tx.inputs[0].sequenceNumber = options.sequence!
        tx.nLockTime = Number(options.lockTime!)

        const next = current.next()
        next.lastHeight = BigInt(options.lockTime!)
        tx.addOutput(
            new bsv.Transaction.Output({
                script: bsv.Script.fromHex(
                    LockLikeMint1ColorParallelTiered.minterScriptHex(
                        next,
                        current.supply
                    )
                ),
                satoshis: 1,
            })
        )

        tx.change(options.changeAddress || defaultAddress)
        return { tx, atInputIndex: 0, nexts: [] }
    }
}
