/**
 * Client-side AIP (Author Identity Protocol) signing utility.
 * Signs content with the active BRC-100 wallet.
 */

import {
    type BSocialImagePayload,
    type BSocialPostType,
} from '@/app/lib/bsocial-payload';

export interface AIPSignatureData {
    signature: string;     // First output's base64 signature (single-output convenience)
    signatures: string[];  // Per-output base64 signatures (one per OP_RETURN output)
    address: string;       // User's owner address (signing address)
}

/**
 * Sign content using the connected BRC-100 wallet.
 */
export async function signContentWithActiveWallet(
    content: string,
    replyToTxid?: string,
    image?: BSocialImagePayload,
    type: BSocialPostType = replyToTxid ? 'reply' : 'post'
): Promise<AIPSignatureData | null> {
    const { signWithAIPBrc100 } = await import('@/app/lib/brc100/aip');
    return signWithAIPBrc100(content, replyToTxid, image, type);
}
