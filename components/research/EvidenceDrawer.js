import { useEffect, useId, useRef } from 'react';
import styles from './EvidenceDrawer.module.css';

export default function EvidenceDrawer({ title = 'Evidence', onClose, children }) {
  const titleId = useId();
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    const narrow = window.matchMedia('(max-width: 900px)');
    function present() {
      if (dialog.open) dialog.close();
      if (narrow.matches) {
        dialog.showModal();
        document.body.style.overflow = 'hidden';
      } else {
        dialog.show();
        document.body.style.overflow = previousOverflow;
      }
    }
    present();
    narrow.addEventListener('change', present);
    return () => {
      narrow.removeEventListener('change', present);
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    function dismiss(event) {
      if (event.key === 'Escape' && !window.matchMedia('(max-width: 900px)').matches) onClose();
    }
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [onClose]);

  return <dialog data-evidence-drawer ref={ref} aria-labelledby={titleId} className={styles.drawer}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right) onClose();
    }}>
    <header className={styles.heading}>
      <h2 id={titleId}>{title}</h2>
      <button type="button" onClick={onClose} aria-label="Close evidence">Close <span aria-hidden="true">×</span></button>
    </header>
    <div className={styles.contents}>{children}</div>
  </dialog>;
}
