import { listSessionFiles, type WorkspaceBrowseResponse } from '@/lib/api'

type WorkspaceFileListCacheEntry = {
  response?: WorkspaceBrowseResponse
  request?: Promise<WorkspaceBrowseResponse>
  usedAt: number
}

const workspaceFileListCacheLimit = 100
const workspaceFileListCache = new Map<string, WorkspaceFileListCacheEntry>()
let workspaceFileListFetch = globalThis.fetch

function workspaceFileListCacheKey(sessionID: string, path: string, refreshKey: number) {
  return `${sessionID}:${refreshKey}:${path}`
}

export function listSessionFilesOnce(sessionID: string, path: string, refreshKey: number) {
  if (workspaceFileListFetch !== globalThis.fetch) {
    workspaceFileListCache.clear()
    workspaceFileListFetch = globalThis.fetch
  }
  const key = workspaceFileListCacheKey(sessionID, path, refreshKey)
  const existing = workspaceFileListCache.get(key)
  if (existing?.response) {
    existing.usedAt = Date.now()
    return Promise.resolve(existing.response)
  }
  if (existing?.request) return existing.request

  const request = listSessionFiles(sessionID, path)
    .then((response) => {
      workspaceFileListCache.set(key, { response, usedAt: Date.now() })
      evictWorkspaceFileListCache()
      return response
    })
    .catch((error) => {
      workspaceFileListCache.delete(key)
      throw error
    })
  workspaceFileListCache.set(key, { request, usedAt: Date.now() })
  return request
}

export function invalidateWorkspaceFileListCache(sessionID: string, path: string) {
  for (const key of workspaceFileListCache.keys()) {
    if (key.startsWith(`${sessionID}:`) && key.endsWith(`:${path}`)) workspaceFileListCache.delete(key)
  }
}

function evictWorkspaceFileListCache() {
  if (workspaceFileListCache.size <= workspaceFileListCacheLimit) return
  const oldest = [...workspaceFileListCache.entries()]
    .sort((left, right) => left[1].usedAt - right[1].usedAt)
    .slice(0, workspaceFileListCache.size - workspaceFileListCacheLimit)
  for (const [key] of oldest) workspaceFileListCache.delete(key)
}
