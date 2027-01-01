import { useState } from "react";

const PAGE_SIZE = 25;

export function CatalogueImportPreview({ kind, items, busy, onConfirm, onCancel }) {
  const [page, setPage] = useState(0);
  const isMedicine = kind === "medicine";
  const pageCount = Math.ceil(items.length / PAGE_SIZE);
  const pageItems = items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const added = items.filter((item) => item.disposition === "add").length;
  const updated = items.length - added;

  return (
    <section className="catalogue-import-preview" aria-label={`${isMedicine ? "Medicine" : "Laboratory test"} import preview`}>
      <div className="catalogue-import-preview-head">
        <div>
          <b>Review import before saving</b>
          <p>{added} new · {updated} matching existing · {items.length} total</p>
        </div>
        <div className="catalogue-import-preview-actions">
          <button type="button" className="btn sm line" disabled={busy} onClick={onCancel}>Cancel</button>
          <button type="button" className="btn sm" disabled={busy} onClick={onConfirm}>{busy ? "Importing…" : "Confirm import"}</button>
        </div>
      </div>
      <p className="note">
        {isMedicine
          ? "Existing availability and quantities are preserved. A blank price keeps the current price, or defaults to ₦0 for a new medicine."
          : "Existing availability is preserved. Blank price or turnaround values keep existing settings; new tests default to ₦0 and 1 hour."}
      </p>
      <div className="catalogue-import-table-wrap">
        <table className="catalogue-import-table">
          <thead><tr>
            <th>{isMedicine ? "Medicine" : "Laboratory test"}</th>
            {isMedicine && <th>Strength</th>}
            <th>Price (₦)</th>
            {!isMedicine && <th>Turnaround</th>}
            <th>Action</th>
          </tr></thead>
          <tbody>{pageItems.map((item, index) => (
            <tr key={`${item.test || item.drug}:${page * PAGE_SIZE + index}`}>
              <td>{isMedicine ? item.drug : item.test}</td>
              {isMedicine && <td>{item.strength || "—"}</td>}
              <td>{Number(item.price).toLocaleString()}</td>
              {!isMedicine && <td>{item.hours === null ? "Not set" : `${item.hours} hours`}</td>}
              <td>{item.disposition === "add" ? "Add" : "Update"}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {pageCount > 1 && <div className="catalogue-import-pagination">
        <button type="button" className="btn sm line" disabled={page === 0} onClick={() => setPage((current) => current - 1)}>Previous</button>
        <span>Page {page + 1} of {pageCount}</span>
        <button type="button" className="btn sm line" disabled={page + 1 === pageCount} onClick={() => setPage((current) => current + 1)}>Next</button>
      </div>}
    </section>
  );
}
