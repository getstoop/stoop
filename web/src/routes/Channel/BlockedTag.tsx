// On the author line of a row by someone the reader blocked, once they
// opened it: says why it is marked, and Hide puts the placeholder back.
export function BlockedTag({ onHide }: { onHide: () => void }) {
  return (
    <>
      <span className="blocked-tag">Blocked</span>
      <button type="button" className="link blocked-hide" onClick={onHide}>
        Hide
      </button>
    </>
  );
}
