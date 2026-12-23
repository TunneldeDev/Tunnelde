import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import type { RdpCertificateChallenge } from "@/lib/api/rdp";

export function RdpCertificateReview({
  certificate,
  pending,
  onTrust,
  onCancel,
}: {
  certificate: RdpCertificateChallenge;
  pending: boolean;
  onTrust(): void;
  onCancel?(): void;
}) {
  const { t } = useTranslation();
  const certificateChanged = Boolean(certificate.previousFingerprint);
  return (
    <section
      className={`rdp-certificate ${certificateChanged ? "is-changed" : "is-unknown"}`}
      role="alert"
    >
      <strong>{t(certificateChanged ? "rdp.certificateChanged" : "rdp.certificateUnknown")}</strong>
      <p>{t("rdp.certificateHint", { host: certificate.host, port: certificate.port })}</p>
      {certificate.previousFingerprint ? (
        <p>
          <span>{t("rdp.previousFingerprint")}</span>
          <code>{certificate.previousFingerprint}</code>
        </p>
      ) : null}
      <p>
        <span>{t("rdp.fingerprint")}</span>
        <code>{certificate.fingerprint}</code>
      </p>
      <Button
        variant={certificateChanged ? "danger" : "primary"}
        disabled={pending}
        leading={pending ? <RefreshCw size={13} /> : undefined}
        onClick={onTrust}
      >
        {t(certificateChanged ? "rdp.replaceCertificate" : "rdp.trustCertificate")}
      </Button>
      {onCancel && (
        <Button disabled={pending} onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      )}
    </section>
  );
}
