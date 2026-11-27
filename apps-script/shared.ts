import { templateData, validateRow } from "../src/contractData";
import { documentTitle, requiresPassport, selectTemplate } from "../src/templates";

Object.assign(globalThis, { AutoDoc: { templateData, validateRow, documentTitle, requiresPassport, selectTemplate } });
