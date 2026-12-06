import { revalidateTag } from 'next/cache';
import { bumpOverlayCacheEpoch } from '@/app/lib/overlay/cache-epoch';
import { NextResponse } from 'next/server';
import { getRawTransactionHexForTxid } from '@/app/lib/beef-cache';
import { PrivateKey, Transaction, P2PKH, Script } from '@bsv/sdk';
import {
    appendAIPToOutputs,
    base64ToBytes,
    buildUnsignedBSocialOutputs,
    chunkToBytes,
    DEFAULT_APP_NAME,
    type BSocialChunk,
    type BSocialImagePayload,
    type BSocialPostType,
    type BSocialOutput,
} from '@/app/lib/bsocial-payload';
import {
    ACCEPTED_POST_IMAGE_TYPES,
    MAX_POST_IMAGE_BYTES,
} from '@/app/lib/post-image-utils';
import { ingestBsocialTransaction } from '@/app/lib/overlay/bsocial';
import {
    isServerWalletConfigured,
    sponsorOpReturnAction,
} from '@/app/lib/brc100/server-wallet';

const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || DEFAULT_APP_NAME;

// Match the lock flow mining fee: 200 sat/kB = 0.2 sat/byte.
const FEE_PER_KB = 100;
const FEE_RATE = FEE_PER_KB / 1000;

type WocUnspentRow = {
    value?: number;
    satoshis?: number;
    txid?: string;
    tx_hash?: string;
    vout?: number;
    tx_pos?: number;
    isSpentInMempoolTx?: boolean;
};

type NormalizedPaymentUtxo = {
    satoshis: number;
    txid: string;
    vout: number;
    script: string;
};

// Server-side UTXO fetching
async function getPaymentUTXOs(address: string, amount: number): Promise<Array<{
    txid: string;
    vout: number;
    satoshis: number;
    script: string;
}>> {
    console.log(`[sign-and-pay] Fetching UTXOs for address: ${address}, amount needed: ${amount}`);

    const response = await fetch(`https://api.whatsonchain.com/v1/bsv/main/address/${address}/unspent/all`);

    if (!response.ok) {
        const errorText = await response.text();
        console.error(`WhatsOnChain API error (${response.status}):`, errorText);
        throw new Error(`Failed to fetch UTXOs from WhatsOnChain (status: ${response.status})`);
    }

    const responseData = await response.json();
    const allUtxos: WocUnspentRow[] =
        responseData && Array.isArray(responseData.result) ? responseData.result : [];
    console.log(`[sign-and-pay] Received ${allUtxos.length} total UTXOs`);

    // Filter out UTXOs that are already spent in unconfirmed transactions
    const availableUtxos = allUtxos.filter((utxo: WocUnspentRow) => !utxo.isSpentInMempoolTx);
    console.log(`[sign-and-pay] Filtered to ${availableUtxos.length} available UTXOs`);

    // Normalize UTXOs
    const normalizedUtxos: NormalizedPaymentUtxo[] = availableUtxos.map((utxo: WocUnspentRow) => ({
        satoshis: utxo?.value || utxo?.satoshis || 0,
        txid: utxo?.txid || utxo.tx_hash || '',
        vout: utxo.vout === undefined ? utxo.tx_pos ?? 0 : utxo.vout,
        script: '' // Will be fetched from source transaction
    }));

    // Select UTXOs to cover the required amount
    const cache: NormalizedPaymentUtxo[] = [];
    let totalSatoshis = 0;

    for (const utxo of normalizedUtxos) {
        if (utxo.satoshis > 1) {
            // Check if a single UTXO can cover the amount
            const foundUtxo = normalizedUtxos.find((u) => u.satoshis >= amount + 2);
            if (foundUtxo) {
                return [{
                    satoshis: foundUtxo.satoshis,
                    txid: foundUtxo.txid,
                    vout: foundUtxo.vout,
                    script: ''
                }];
            }
            cache.push(utxo);
            if (amount) {
                totalSatoshis = cache.reduce((a, curr) => a + curr.satoshis, 0);
                if (totalSatoshis >= amount) {
                    return cache.map(u => ({
                        satoshis: u.satoshis,
                        txid: u.txid,
                        vout: u.vout,
                        script: ''
                    }));
                }
            } else {
                return normalizedUtxos.map((u) => ({
                    satoshis: u.satoshis,
                    txid: u.txid,
                    vout: u.vout,
                    script: ''
                }));
            }
        }
    }
    return [];
}

// Build OP_RETURN script with BSocial data
function buildOpReturnScript(payload: BSocialOutput): Script {
    // Build the OP_RETURN script manually
    // OP_FALSE (0x00) + OP_RETURN (0x6a) + push data items
    const chunks: number[] = [];

    // OP_FALSE OP_RETURN
    chunks.push(0x00);
    chunks.push(0x6a);

    for (const item of payload) {
        const data = Buffer.from(chunkToBytes(item as BSocialChunk));
        const len = data.length;

        if (len === 0) {
            // OP_0
            chunks.push(0x00);
        } else if (len <= 75) {
            // Direct push
            chunks.push(len);
            const bytes = Array.from(data);
            for (const byte of bytes) {
                chunks.push(byte);
            }
        } else if (len <= 255) {
            // OP_PUSHDATA1
            chunks.push(0x4c);
            chunks.push(len);
            const bytes = Array.from(data);
            for (const byte of bytes) {
                chunks.push(byte);
            }
        } else if (len <= 65535) {
            // OP_PUSHDATA2
            chunks.push(0x4d);
            chunks.push(len & 0xff);
            chunks.push((len >> 8) & 0xff);
            const bytes = Array.from(data);
            for (const byte of bytes) {
                chunks.push(byte);
            }
        } else {
            // OP_PUSHDATA4
            chunks.push(0x4e);
            chunks.push(len & 0xff);
            chunks.push((len >> 8) & 0xff);
            chunks.push((len >> 16) & 0xff);
            chunks.push((len >> 24) & 0xff);
            const bytes = Array.from(data);
            for (const byte of bytes) {
                chunks.push(byte);
            }
        }
    }

    return Script.fromHex(Buffer.from(chunks).toString('hex'));
}

function validateImagePayload(image: unknown): BSocialImagePayload | undefined {
    if (!image) {
        return undefined;
    }

    if (typeof image !== 'object') {
        throw new Error('Invalid image payload');
    }

    const candidate = image as Partial<BSocialImagePayload>;
    if (
        typeof candidate.dataBase64 !== 'string' ||
        typeof candidate.mediaType !== 'string' ||
        typeof candidate.size !== 'number'
    ) {
        throw new Error('Invalid image payload');
    }

    const mediaType = candidate.mediaType.toLowerCase();
    if (!ACCEPTED_POST_IMAGE_TYPES.includes(mediaType)) {
        throw new Error('Unsupported image type');
    }

    const bytes = base64ToBytes(candidate.dataBase64);
    if (bytes.byteLength !== candidate.size) {
        throw new Error('Image size mismatch');
    }

    if (bytes.byteLength > MAX_POST_IMAGE_BYTES) {
        throw new Error('Image must be 1 MB or smaller');
    }

    return {
        dataBase64: candidate.dataBase64,
        mediaType,
        size: bytes.byteLength,
    };
}

export async function POST(req: Request) {
    console.log('--- /api/sign-and-pay POST request received ---');

    try {
        const body = await req.json();
        const { content, type, replyToTxid, aipSignature, aipSignatures, signerAddress, image } = body;
        const postType: BSocialPostType = type === 'reply' ? 'reply' : 'post';
        const finalContent = typeof content === 'string' ? content.trim() : '';
        let imagePayload: BSocialImagePayload | undefined;

        try {
            imagePayload = validateImagePayload(image);
        } catch (validationError) {
            const message = validationError instanceof Error ? validationError.message : 'Invalid image payload';
            return NextResponse.json({ error: message }, { status: 400 });
        }

        if (!finalContent && !imagePayload) {
            return NextResponse.json({ error: 'Add text or an image before posting' }, { status: 400 });
        }

        if (postType === 'reply' && (typeof replyToTxid !== 'string' || !replyToTxid.trim())) {
            return NextResponse.json({ error: 'Missing reply parent transaction' }, { status: 400 });
        }

        const normalizedSignatures: string[] = Array.isArray(aipSignatures)
            ? aipSignatures.filter((sig): sig is string => typeof sig === 'string' && sig.trim().length > 0)
            : typeof aipSignature === 'string' && aipSignature.trim().length > 0
                ? [aipSignature]
                : [];

        if (
            normalizedSignatures.length === 0 ||
            typeof signerAddress !== 'string' ||
            !signerAddress.trim()
        ) {
            return NextResponse.json(
                { error: 'Missing AIP signature or signer address; unlock wallet and try again' },
                { status: 400 }
            );
        }

        const unsignedOutputs = buildUnsignedBSocialOutputs({
            content: finalContent,
            appName: APP_NAME,
            type: postType,
            replyToTxid,
            image: imagePayload,
        });

        if (normalizedSignatures.length !== unsignedOutputs.length) {
            return NextResponse.json(
                {
                    error: `Expected ${unsignedOutputs.length} AIP signature(s) for ${unsignedOutputs.length} output(s), got ${normalizedSignatures.length}`,
                },
                { status: 400 }
            );
        }

        const signedOutputs = appendAIPToOutputs(unsignedOutputs, signerAddress, normalizedSignatures);
        console.log(`[sign-and-pay] Using ${normalizedSignatures.length} client-provided AIP signature(s) from address: ${signerAddress}`);
        console.log('[sign-and-pay] Payload created');

        // Build the OP_RETURN script
        const opReturnScripts = signedOutputs.map(buildOpReturnScript);

        let broadcastTxid: string | null = null;
        let signedTxHex: string | null = null;

        if (isServerWalletConfigured()) {
            console.log('[sign-and-pay] Sponsoring transaction via BRC-100 server wallet');
            const sponsored = await sponsorOpReturnAction({
                opReturnScripts,
                description:
                    postType === 'reply' ? 'VZN.gold BSocial reply' : 'VZN.gold BSocial post',
            });
            broadcastTxid = sponsored.txid;
            signedTxHex = sponsored.rawTxHex;
            console.log(`[sign-and-pay] BRC-100 server wallet broadcast txid: ${broadcastTxid}`);
        } else {
            // Fallback: legacy single-address APP_PAYMENT_KEY flow when SERVER_WALLET_PRIVATE_KEY is unset
            const appPaymentKey = process.env.APP_PAYMENT_KEY;
            if (!appPaymentKey) {
                console.error('Neither SERVER_WALLET_PRIVATE_KEY nor APP_PAYMENT_KEY is configured on the server');
                return NextResponse.json({ error: 'Server configuration error' }, { status: 500 });
            }

            // Create private key from WIF
            const privateKey = PrivateKey.fromWif(appPaymentKey);
            const address = privateKey.toAddress();

            console.log(`[sign-and-pay] App wallet address (legacy fallback): ${address}`);

            // Estimate transaction size for fee calculation
            // Base tx size + OP_RETURN outputs + P2PKH input + P2PKH change output
            const opReturnOutputsSize = opReturnScripts.reduce(
                (total, script) => total + (script.toHex().length / 2) + 9,
                0
            );
            const estimatedTxSize = 10 + opReturnOutputsSize + 148 + 34; // overhead + opreturns + input + change
            const txFee = Math.ceil(estimatedTxSize * FEE_RATE) + 1;

            console.log(`[sign-and-pay] Estimated tx size: ${estimatedTxSize}, fee: ${txFee}`);

            // Get UTXOs for the transaction
            const utxos = await getPaymentUTXOs(address, txFee);
            console.log(`[sign-and-pay] Selected ${utxos.length} UTXOs`);

            if (!utxos.length) {
                return NextResponse.json({ error: 'Insufficient funds in app wallet' }, { status: 500 });
            }

            // Create transaction
            const tx = new Transaction();

            // Add inputs with source transactions
            for (const utxo of utxos) {
                // Fetch source transaction (1sat-stack BEEF first, then WOC/Bitails fallback)
                const sourceTxHex = (await getRawTransactionHexForTxid(utxo.txid)).replace(/"/g, '');
                const sourceTransaction = Transaction.fromHex(sourceTxHex);

                // Create unlocking script template for P2PKH
                const unlockingScriptTemplate = new P2PKH().unlock(
                    privateKey,
                    'all',
                    false,
                    utxo.satoshis,
                    sourceTransaction.outputs[utxo.vout].lockingScript
                );

                tx.addInput({
                    sourceTransaction,
                    sourceOutputIndex: utxo.vout,
                    unlockingScriptTemplate,
                    sequence: 0xffffffff
                });
            }

            // Add OP_RETURN output(s)
            for (const opReturnScript of opReturnScripts) {
                tx.addOutput({
                    lockingScript: opReturnScript,
                    satoshis: 0
                });
            }

            // Calculate total input satoshis
            const inputSatoshis = utxos.reduce((t, e) => t + e.satoshis, 0);

            // Add change output if needed
            const changeAmount = inputSatoshis - txFee;
            if (changeAmount > 0) {
                tx.addOutput({
                    lockingScript: new P2PKH().lock(address),
                    satoshis: changeAmount,
                    change: true
                });
            }

            // Keep the manually calculated fee/change so posts match the lock mining fee.
            await tx.sign();

            const outputSatoshis = tx.outputs.reduce((total, output) => total + (output.satoshis ?? 0), 0);
            const actualFee = inputSatoshis - outputSatoshis;
            const txSizeBytes = tx.toHex().length / 2;
            const actualFeeRate = txSizeBytes > 0 ? (actualFee * 1000) / txSizeBytes : 0;
            console.log(
                `[sign-and-pay] Final tx size: ${txSizeBytes} bytes, fee: ${actualFee} sats, fee rate: ${actualFeeRate.toFixed(3)} sat/kB`
            );

            signedTxHex = tx.toHex();
            console.log('[sign-and-pay] Transaction signed, broadcasting...');

            // Broadcast the transaction
            const broadcastResponse = await fetch('https://api.bitails.io/tx/broadcast', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ raw: signedTxHex })
            });

            if (!broadcastResponse.ok) {
                const errorBody = await broadcastResponse.text();
                console.error('[sign-and-pay] Broadcast error:', errorBody);
                try {
                    const errorJson = JSON.parse(errorBody);
                    const message = errorJson.message || errorJson.detail || errorJson.description || errorJson.error || errorBody;
                    return NextResponse.json({ error: `Broadcast failed: ${message}` }, { status: 500 });
                } catch (e) {
                    return NextResponse.json({ error: `Broadcast failed: ${errorBody}` }, { status: 500 });
                }
            }

            const result = await broadcastResponse.json();
            console.log('[sign-and-pay] Broadcast result:', result);

            if (result && (result.error || result.message || result.description)) {
                const message = result.error?.message || result.error || result.message || result.description || 'Unknown broadcast error';
                return NextResponse.json({ error: `Broadcast failed: ${message}` }, { status: 500 });
            }

            if (result && result.txid) {
                broadcastTxid = result.txid;
                console.log(`[sign-and-pay] Transaction broadcast successfully: ${broadcastTxid}`);
            }
        }

        if (broadcastTxid && signedTxHex) {
            // Index into the bsocial overlay immediately so the NEW feed and reply
            // threads see the tx before the next mined block.
            let ingested = false
            let ingestError: unknown = null
            for (let attempt = 0; attempt < 3 && !ingested; attempt++) {
                try {
                    const ingestedTxid = await ingestBsocialTransaction(signedTxHex);
                    console.log(`[sign-and-pay] Ingested into bsocial overlay: ${ingestedTxid || broadcastTxid}`);
                    ingested = true
                } catch (error) {
                    ingestError = error
                }
            }

            if (!ingested) {
                console.warn('[sign-and-pay] bsocial overlay ingest failed:', ingestError);
                if (postType === 'reply') {
                    return NextResponse.json(
                        {
                            error: 'Reply was broadcast, but the bsocial overlay did not accept it.',
                            txid: broadcastTxid,
                        },
                        { status: 502 }
                    );
                }
            }

            if (postType === 'post') {
                bumpOverlayCacheEpoch('posts');
                revalidateTag('new-feed', { expire: 0 });
            }

            return NextResponse.json({ txid: broadcastTxid }, { status: 201 });
        }

        return NextResponse.json({ error: 'Unexpected broadcast response' }, { status: 502 });

    } catch (error: unknown) {
        console.error('[sign-and-pay] Error:', error);
        const errorMessage = error instanceof Error ? error.message : String(error);
        return NextResponse.json({ error: `Failed to process transaction: ${errorMessage}` }, { status: 500 });
    }
}
