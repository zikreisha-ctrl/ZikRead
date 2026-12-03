async function directory() {
  if (!navigator.storage?.getDirectory) {
    throw new Error('File storage requires a browser with OPFS support and a secure connection.')
  }
  const root = await navigator.storage.getDirectory()
  return root.getDirectoryHandle('zikread-documents', { create: true })
}

export async function saveBinary(blob: Blob) {
  const folder = await directory()
  const key = crypto.randomUUID()
  try {
    const file = await folder.getFileHandle(key, { create: true })
    const writable = await file.createWritable()
    try {
      await writable.write(blob)
      await writable.close()
    } catch (error) {
      await writable.abort().catch(() => undefined)
      throw error
    }
    return key
  } catch (error) {
    await folder.removeEntry(key).catch(() => undefined)
    throw error
  }
}

export async function readBinary(key: string) {
  const folder = await directory()
  return (await folder.getFileHandle(key)).getFile()
}

export async function removeBinary(key: string) {
  const folder = await directory()
  await folder.removeEntry(key)
}
