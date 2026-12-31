// The multipart envelope needs headroom below the host's request limit.
export const MB = 1024 * 1024;
export const partSize = 2 * MB;
export const directSize = 4 * MB;
export const maxSize = { file: 10 * MB, audio: 8 * MB };
export type UploadField = keyof typeof maxSize;
export function checkSize(field: UploadField, size: number) {
  if (!size || size > maxSize[field])
    throw Error(
      field === "audio"
        ? "Envie áudio de até 8 MB."
        : "Envie um arquivo de até 10 MB.",
    );
}
