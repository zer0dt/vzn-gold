/**
 * Client-side AIP (Author Identity Protocol) signing utility.
 * Signs content with the user's owner key (builtin WIF) or BRC-100 wallet.
 */

import { PrivateKey, BSM } from '@bsv/sdk';
import {
    buildAIPMessageBytes,
    buildUnsignedBSocialOutputs,
    DEFAULT_APP_NAME,
    type BSocialImagePayload,
    type BSocialPostType,
} from '@/app/lib/bsocial-payload';
import { getWalletMode } from '@/app/lib/brc100/client';

const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || DEFAULT_APP_NAME;

export interface AIPSignatureData {
    signature: string;  // Base64 encoded signature
    address: string;    // User's owner address (signing address)
}

/**
 * Sign content with the user's owner key for AIP protocol (builtin WIF path).
 */
export function signWithAIP(
    content: string,
    ownerKeyWif: string,
    replyToTxid?: string,
    image?: BSocialImagePayload,
    type: BSocialPostType = replyToTxid ? 'reply' : 'post'
): AIPSignatureData | null {
    try {
        const privateKey = PrivateKey.fromWif(ownerKeyWif);
        const address = privateKey.toAddress();

        const outputs = buildUnsignedBSocialOutputs({
            content,
            appName: APP_NAME,
            type,
            replyToTxid,
            image,
        });

        if (outputs.length === 0) {
            return null;
        }

        const signatureBase64 = BSM.sign(buildAIPMessageBytes(outputs), privateKey, 'base64') as string;

        return {
            signature: signatureBase64,
            address: address
        };
    } catch (error) {
        console.error('Error signing with AIP:', error);
        return null;
    }
}

/**
 * Sign content using the active wallet mode (builtin WIF or BRC-100).
 */
export async function signContentWithActiveWallet(
    content: string,
    replyToTxid?: string,
    image?: BSocialImagePayload,
    type: BSocialPostType = replyToTxid ? 'reply' : 'post'
): Promise<AIPSignatureData | null> {
    const mode = getWalletMode();

    if (mode === 'brc100') {
        const { signWithAIPBrc100 } = await import('@/app/lib/brc100/aip');
        return signWithAIPBrc100(content, replyToTxid, image, type);
    }

    const ownerKeyWif = getOwnerKey();
    if (!ownerKeyWif) {
        return null;
    }
    return signWithAIP(content, ownerKeyWif, replyToTxid, image, type);
}

/**
 * Get the user's owner key from sessionStorage (builtin wallet only).
 */
export function getOwnerKey(): string | null {
    if (typeof window === 'undefined') return null;
    return sessionStorage.getItem('ownerKey');
}
