/**
 * Browser stub for Node builtins aliased in next.config (fs, os, module, …).
 * `path` is aliased to path-browserify instead — Next metadata SSR needs a real
 * path.posix.join.
 *
 * fflate (via @1sat/wallet) imports createRequire from 'module' and optionally
 * require('worker_threads') inside a try/catch — createRequire must throw so
 * fflate falls back to the browser path.
 */

export function createRequire(_filename?: string) {
  return function requireStub(id: string): never {
    throw new Error(`Node require('${id}') is not available in the browser`)
  }
}

export function join(...parts: Array<string | null | undefined>): string {
  const joined = parts
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join('/')
    .replace(/\/{2,}/g, '/')
  return joined
}

export function resolve(...parts: Array<string | null | undefined>): string {
  return join(...parts)
}

export function dirname(p: string): string {
  if (!p) return '.'
  const normalized = p.replace(/\/+$/, '')
  const idx = normalized.lastIndexOf('/')
  if (idx === -1) return '.'
  if (idx === 0) return '/'
  return normalized.slice(0, idx)
}

export function basename(p: string, ext?: string): string {
  const base = (p || '').split('/').pop() || ''
  if (ext && base.endsWith(ext)) return base.slice(0, -ext.length)
  return base
}

export function extname(p: string): string {
  const base = basename(p)
  const idx = base.lastIndexOf('.')
  return idx > 0 ? base.slice(idx) : ''
}

export function isAbsolute(p: string): boolean {
  return typeof p === 'string' && (p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p))
}

export const sep = '/'
export const delimiter = ':'
export const posix = {
  join,
  resolve,
  dirname,
  basename,
  extname,
  isAbsolute,
  sep,
  delimiter,
}

const emptyModule = {
  createRequire,
  join,
  resolve,
  dirname,
  basename,
  extname,
  isAbsolute,
  sep,
  delimiter,
  posix,
}

export default emptyModule
