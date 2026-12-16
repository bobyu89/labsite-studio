// Save only the identifiers returned by a signed-in read of the cloud version.
// The record is useful when stored separately, not a digital signature.
const format = "LabSite/receipt/1";
const sha = /^[a-f0-9]{64}$/;
export function archiveReceipt(slug, commit) {
  if (!slug || !sha.test(commit?.id) || !sha.test(commit?.tree))
    throw new Error("雲端版本資料不完整。");
  return { format, site: slug, commit: commit.id, tree: commit.tree };
}

export function checkReceipt(receipt, meta) {
  if (!receipt || receipt.format !== format || receipt.site !== meta.site ||
      receipt.commit !== meta.commit || receipt.tree !== meta.tree || !sha.test(receipt.tree))
    throw new Error("網站、版本或檔案內容與核對單不符，請檢查備份來源。");
  return receipt.tree;
}
