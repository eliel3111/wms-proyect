
import { useEffect, useRef, useId } from "react";

import {
    CheckCircle2,
    ClipboardCheck,
} from "lucide-react";

import "../styles/InspectionApprovedModal.css";

// ============================================================
// TYPES
// ============================================================

interface InspectionApprovedModalProps {
    onClose: () => void;
}

// ============================================================
// CONFIGURATION
// ============================================================

const FLASH_DURATION = 800;

const VISIBLE_DURATION = 3000;

// ============================================================
// COMPONENT
// ============================================================

export default function InspectionApprovedModal({
    onClose
}: InspectionApprovedModalProps) {

    const dialogRef =
        useRef<HTMLDialogElement>(null);

    const titleId = useId();

    const descriptionId = useId();

    // ========================================================
    // OPEN MODAL AND AUTOMATIC CLOSE
    // ========================================================

    useEffect(() => {

        const dialog = dialogRef.current;

        if (!dialog) {
            return;
        }

        // Abrir por encima de toda la aplicación.

        if (!dialog.open) {
            dialog.showModal();
        }

        // Respetar configuración de accesibilidad.

        const reducedMotion = window.matchMedia(
            "(prefers-reduced-motion: reduce)"
        ).matches;

        const totalDuration = reducedMotion
            ? VISIBLE_DURATION
            : FLASH_DURATION + VISIBLE_DURATION;

        // ====================================================
        // AUTO CLOSE
        // ====================================================

        const timeout = window.setTimeout(() => {

            onClose();

        }, totalDuration);

        // ====================================================
        // CLEANUP
        // ====================================================

        return () => {

            window.clearTimeout(timeout);

            if (dialog.open) {
                dialog.close();
            }

        };

    }, [onClose]);

    // ========================================================
    // RENDER
    // ========================================================

    return (

        <dialog
            ref={dialogRef}
            className="inspection-approved-modal"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            onCancel={(event) => {
                event.preventDefault();
            }}
        >

            <div className="inspection-approved-content">

                {/* ===========================================
                    SUCCESS ICON
                =========================================== */}

                <div className="inspection-approved-icon-wrapper">

                    <CheckCircle2
                        size={68}
                        strokeWidth={2.3}
                        aria-hidden="true"
                    />

                </div>

                {/* ===========================================
                    EYEBROW
                =========================================== */}

                <span className="inspection-approved-eyebrow">

                    CONTROL DE INSPECCIÓN

                </span>

                {/* ===========================================
                    TITLE
                =========================================== */}

                <h1
                    id={titleId}
                    className="inspection-approved-title"
                >

                    ¡INSPECCIÓN CORRECTA!

                </h1>

                {/* ===========================================
                    DESCRIPTION
                =========================================== */}

                <p
                    id={descriptionId}
                    className="inspection-approved-description"
                >

                    Todos los productos han sido
                    inspeccionados correctamente.

                </p>

                {/* ===========================================
                    APPROVED STATUS
                =========================================== */}

                <div className="inspection-approved-status">

                    <ClipboardCheck
                        size={27}
                        strokeWidth={2.2}
                        aria-hidden="true"
                    />

                    <span>
                        APROBADO
                    </span>

                </div>

                {/* ===========================================
                    AUTOMATIC CLOSE PROGRESS
                =========================================== */}

                <div
                    className="inspection-approved-progress-track"
                    aria-hidden="true"
                >

                    <div className="inspection-approved-progress-fill" />

                </div>

                {/* ===========================================
                    FOOTER
                =========================================== */}

                <span className="inspection-approved-footer">

                    Esta ventana se cerrará automáticamente.

                </span>

            </div>

        </dialog>

    );

}
