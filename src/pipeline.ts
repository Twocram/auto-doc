import { prepareDocument } from "./generate";
import { createDocInDrive } from "./drive";
import { readRow, writeResult } from "./sheets";

export async function generateForRow(rowNumber: number): Promise<{ url: string; privateDocument: boolean } | { error: string }> {
  try {
    const row = await readRow(rowNumber);
    let document: ReturnType<typeof prepareDocument>;
    try {
      document = prepareDocument(row);
    } catch (e) {
      const message = (e as Error).message;
      await writeResult(rowNumber, message, "");
      return { error: message };
    }

    const { url } = await createDocInDrive(document.docx, document.fileName, document.privateDocument);
    await writeResult(rowNumber, "Сгенерирован", url);
    return { url, privateDocument: document.privateDocument };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
