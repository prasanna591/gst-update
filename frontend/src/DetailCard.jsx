import { Modal } from "./ui";

export default function DetailCard({ detail, onClose, actions }) {
  if (!detail) return null;
  const rows = (detail.rows || []).filter(([, value]) => value !== null && value !== undefined && value !== "");

  return (
    <Modal
      open
      onClose={onClose}
      title={detail.title}
      subtitle={detail.subtitle}
      className="detail-card"
      actions={actions}
    >
      {rows.length > 0 && (
        <dl className="detail-card-grid">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {detail.note && (
        <div className="detail-card-note">
          <strong>Notes</strong>
          <p>{detail.note}</p>
        </div>
      )}
    </Modal>
  );
}
