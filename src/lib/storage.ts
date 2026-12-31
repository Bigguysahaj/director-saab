import "server-only";
import { diskStorage } from "./diskStorage";
import type { RecordStorage } from "./storageTypes";

/** The storage in use. Disk is the only one for now; DynamoDB is ENG-079. */
export function storage(): RecordStorage {
  return diskStorage;
}
