const signatures = {
  jpg: [255, 216, 255],
  png: [137, 80, 78, 71, 13, 10, 26, 10],
}

export function imageExtension(data) {
  for (const [extension, signature] of Object.entries(signatures)) {
    if (signature.every((byte, index) => byte === data[index])) return extension
  }
  const header = new TextDecoder().decode(data.subarray(0, 12))
  if (header.startsWith('RIFF') && header.endsWith('WEBP')) return 'webp'
  return null
}

export const imageTypes = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
