// Client for passkey cloud backup. Sealing/unsealing happens here on the device (SDK prfWrap);
// the API only ever receives the sealed blob, its lookup id, and the write token.
import {
  makeCloudBackup, openCloudBackup, cloudLookupId, cloudWriteToken,
  type CloudBackupBlob,
} from "@batin/sdk";

const API = "/api/passkey-backup/v1";

async function fail(r: Response, fallback: string): Promise<Error> {
  const b = await r.json().catch(() => null);
  return new Error(b?.error || fallback);
}

/** Seal the seed with this passkey and upload the blob. Returns when the server has it. */
export async function uploadCloudBackup(
  seed: Uint8Array,
  prf: { credentialId: Uint8Array; prfOutput: Uint8Array },
): Promise<void> {
  const { lookupId, writeToken, blob } = await makeCloudBackup(seed, prf);
  const r = await fetch(API, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: lookupId, writeToken, blob }),
  });
  if (!r.ok) throw await fail(r, "Couldn't save the passkey backup. Try again.");
}

/** Fetch and unseal the backup for this passkey. Throws plain-words errors. */
export async function downloadCloudBackup(
  prf: { credentialId: Uint8Array; prfOutput: Uint8Array },
): Promise<{ seed: Uint8Array; blob: CloudBackupBlob }> {
  const r = await fetch(`${API}?id=${encodeURIComponent(cloudLookupId(prf.credentialId))}`, { cache: "no-store" });
  if (r.status === 404) throw new Error("No passkey backup found for this passkey. It may never have been turned on, or it was made under a different passkey.");
  if (!r.ok) throw await fail(r, "Couldn't reach the backup service. Check your connection and try again.");
  const { blob } = await r.json();
  try {
    return { seed: await openCloudBackup(blob, prf), blob };
  } catch {
    throw new Error("That passkey couldn't open its backup. Restore from your backup file instead.");
  }
}

/** Remove the cloud copy. Only the passkey holder can derive the token this needs. */
export async function deleteCloudBackup(prf: { credentialId: Uint8Array; prfOutput: Uint8Array }): Promise<void> {
  const r = await fetch(API, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: cloudLookupId(prf.credentialId), writeToken: cloudWriteToken(prf.prfOutput) }),
  });
  if (!r.ok) throw await fail(r, "Couldn't remove the passkey backup. Try again.");
}
