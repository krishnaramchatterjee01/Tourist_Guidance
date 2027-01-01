import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  MAX_NOTE_LENGTH,
  PASSPORT_PRIVACY_DISCLOSURE,
  generateVisitId,
  getLocalTodayIso,
  validateVisitDate,
  normalizeNote,
  buildVisitDraftFromDestination,
  normalizeVisitContentKey
} from '../../utils/passportMetrics';
import {
  acquireScrollLock,
  releaseScrollLock,
  registerOverlayEscape,
  unregisterOverlayEscape
} from '../../utils/scrollPolicy';

const MODAL_LOCK_OWNER = 'travel-passport-visit-modal';

/**
 * Reusable Travel Passport create/edit visit modal shared by SpotDetail and TravelPassport.
 * Reuses Explore India's centralized scrollPolicy lock & Escape stack (no duplicate lock manager).
 *
 * Idempotency contract:
 * - Generates ONE UUID v4 per logical Save operation on open.
 * - Reuses that exact UUID across retries when payload content is unchanged.
 * - Generates a fresh UUID if the user edits draft content after a failed save attempt.
 * - Edit mode always preserves the existing visit's UUID.
 */
export default function VisitRecordModal({
  isOpen,
  mode = 'create', // 'create' | 'edit'
  destination = null, // canonical public destination for create mode
  existingVisit = null, // stored visit record for edit mode
  existingPlaceVisits = [], // used strictly for optional same-day duplicate warning
  onClose,
  onSave
}) {
  const todayIso = useMemo(() => getLocalTodayIso(), [isOpen]);
  const [visitedOn, setVisitedOn] = useState(todayIso);
  const [note, setNote] = useState('');
  const [validationError, setValidationError] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const [saving, setSaving] = useState(false);

  const dateInputRef = useRef(null);
  const previouslyFocusedRef = useRef(null);
  const operationIdRef = useRef(null);
  const lastFailedContentKeyRef = useRef(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return undefined;

    previouslyFocusedRef.current = document.activeElement;
    if (mode === 'edit' && existingVisit) {
      setVisitedOn(existingVisit.visitedOn || todayIso);
      setNote(existingVisit.note || '');
      operationIdRef.current = existingVisit.id;
    } else {
      setVisitedOn(todayIso);
      setNote('');
      operationIdRef.current = generateVisitId();
    }
    lastFailedContentKeyRef.current = null;
    setValidationError(null);
    setSaveError(null);
    setSaving(false);
    inFlightRef.current = false;

    acquireScrollLock(MODAL_LOCK_OWNER);
    registerOverlayEscape(MODAL_LOCK_OWNER, {
      priority: 40,
      onEscape: () => {
        if (!inFlightRef.current) onClose?.();
      }
    });

    const timer = window.setTimeout(() => {
      dateInputRef.current?.focus();
    }, 30);

    return () => {
      window.clearTimeout(timer);
      unregisterOverlayEscape(MODAL_LOCK_OWNER);
      releaseScrollLock(MODAL_LOCK_OWNER);
      if (previouslyFocusedRef.current && typeof previouslyFocusedRef.current.focus === 'function') {
        previouslyFocusedRef.current.focus();
      }
    };
  }, [isOpen, mode, existingVisit?.id, destination?.id, todayIso]);

  if (!isOpen) return null;

  const displayName = mode === 'edit' ? existingVisit?.snapshotName : destination?.name;
  const displayRegion = mode === 'edit'
    ? [existingVisit?.snapshotDistrictName, existingVisit?.snapshotStateName].filter(Boolean).join(', ')
    : [destination?.districtName, destination?.stateName].filter(Boolean).join(', ');
  const activePlaceId = mode === 'edit' ? existingVisit?.placeId : destination?.id;

  const hasSameDayVisit = Boolean(
    activePlaceId &&
      visitedOn &&
      Array.isArray(existingPlaceVisits) &&
      existingPlaceVisits.some(
        (v) =>
          Number(v.placeId) === Number(activePlaceId) &&
          v.visitedOn === visitedOn &&
          (mode !== 'edit' || v.id !== existingVisit?.id)
      )
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (inFlightRef.current) return;

    setValidationError(null);
    setSaveError(null);

    const dateCheck = validateVisitDate(visitedOn, { todayIso });
    if (!dateCheck.valid) {
      setValidationError(dateCheck.error);
      return;
    }

    const noteCheck = normalizeNote(note);
    if (!noteCheck.valid) {
      setValidationError(noteCheck.error);
      return;
    }

    inFlightRef.current = true;
    setSaving(true);

    try {
      if (mode === 'edit' && existingVisit) {
        await onSave?.({
          mode: 'edit',
          id: existingVisit.id,
          updates: { visitedOn: dateCheck.value, note: noteCheck.value }
        });
      } else {
        const draftPayload = buildVisitDraftFromDestination(destination, {
          visitedOn: dateCheck.value,
          note: noteCheck.value
        });
        const currentKey = normalizeVisitContentKey(draftPayload);
        // If user edited content after a failed save attempt, start a new logical operation UUID
        if (lastFailedContentKeyRef.current !== null && lastFailedContentKeyRef.current !== currentKey) {
          operationIdRef.current = generateVisitId();
          lastFailedContentKeyRef.current = null;
        } else if (!operationIdRef.current) {
          operationIdRef.current = generateVisitId();
        }
        const payload = {
          id: operationIdRef.current,
          ...draftPayload
        };
        try {
          await onSave?.({ mode: 'create', payload });
        } catch (err) {
          lastFailedContentKeyRef.current = currentKey;
          throw err;
        }
      }
      lastFailedContentKeyRef.current = null;
      onClose?.();
    } catch (err) {
      setSaveError(err?.message || 'Unable to save visit locally. Please retry.');
    } finally {
      inFlightRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div
      className="tp-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose?.();
      }}
    >
      <div
        className="tp-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tp-visit-modal-title"
      >
        <div className="tp-modal-header">
          <div>
            <p className="tp-modal-kicker">
              {mode === 'edit' ? 'Edit self-reported visit' : 'Self-reported travel record'}
            </p>
            <h2 id="tp-visit-modal-title" className="tp-modal-title">
              {mode === 'edit' ? 'Update visit' : 'Mark as Visited'}
            </h2>
          </div>
          <button
            type="button"
            className="tp-modal-close"
            aria-label="Close visit dialog"
            disabled={saving}
            onClick={() => onClose?.()}
          >
            &times;
          </button>
        </div>

        <div className="tp-modal-dest">
          <strong>{displayName}</strong>
          {displayRegion && <span>{displayRegion}</span>}
        </div>

        <form onSubmit={handleSubmit} className="tp-modal-form" noValidate>
          <div className="tp-field">
            <label htmlFor="tp-visit-date" className="tp-label">
              Visit date <span className="tp-req" aria-hidden="true">*</span>
            </label>
            <input
              ref={dateInputRef}
              id="tp-visit-date"
              type="date"
              className="tp-input"
              max={todayIso}
              value={visitedOn}
              onChange={(e) => setVisitedOn(e.target.value)}
              required
              disabled={saving}
            />
            <span className="tp-hint">Defaults to your local date. Past dates allowed; future dates are blocked.</span>
          </div>

          {hasSameDayVisit && (
            <p className="tp-warning-banner" role="status">
              You already have a visit recorded for this destination on {visitedOn}. Saving will add
              another repeat visit record.
            </p>
          )}

          <div className="tp-field">
            <label htmlFor="tp-visit-note" className="tp-label">
              Personal note (optional, plain text)
            </label>
            <textarea
              id="tp-visit-note"
              className="tp-textarea"
              rows={3}
              maxLength={MAX_NOTE_LENGTH}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Write a brief memory from your visit..."
              disabled={saving}
            />
            <span className="tp-hint">{note.length} / {MAX_NOTE_LENGTH} characters</span>
          </div>

          {validationError && (
            <p className="tp-error-banner" role="alert">{validationError}</p>
          )}
          {saveError && (
            <p className="tp-error-banner" role="alert">{saveError}</p>
          )}

          <p className="tp-modal-disclosure">{PASSPORT_PRIVACY_DISCLOSURE}</p>

          <div className="tp-modal-actions">
            <button
              type="button"
              className="tp-btn-secondary"
              disabled={saving}
              onClick={() => onClose?.()}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="tp-btn-primary"
              disabled={saving}
            >
              {saving ? 'Saving...' : mode === 'edit' ? 'Save changes' : 'Confirm visit'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
