import {
  actorRole, addReader, approveReader, canResetDevice, checkReaderAccess, listMembers, listProfiles, listReaders, listRequests,
  rejectReader, removeMember, removeMemberDevice, requireUser, resetReaderDevice, saveOwnProfile, setMemberRole, signUpReader,
} from "./_reader.js";
import { removePushForEmail } from "./_push.js";

// Accesso membri: un solo dispositivo per membro. Ezio, il Pastore
// e i collaboratori gestiscono i membri ed entrano da più
// dispositivi. Gerarchia: Ezio > Pastore > Collaboratori > Membri,
// applicata dal server in _reader.js (canSetRole/canRemoveMember),
// non solo dai pulsanti dell'interfaccia.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });
  try {
    const action = String(req.body?.action || "check");
    if (action === "signup") {
      const result = await signUpReader(
        req.body?.nome, req.body?.cognome, req.body?.email, req.body?.password,
      );
      if (result.error) {
        return res.status(result.status).json({ ok: false, error: result.error, code: result.code });
      }
      return res.status(200).json({
        ok: true, email: result.email, existing: Boolean(result.existing),
        needsConfirmation: Boolean(result.needsConfirmation),
      });
    }
    if (action === "check") {
      const access = await checkReaderAccess(req, req.body?.deviceId, req.body?.claimDevice === true, req.body?.deviceLabel);
      if (access.error) {
        return res.status(access.status).json({ ok: false, error: access.error, code: access.code, email: access.email, role: access.role });
      }
      return res.status(200).json({ ok: true, email: access.email, role: access.role });
    }
    if (action === "save-profile") {
      const result = await saveOwnProfile(req, req.body?.deviceId, req.body?.nome, req.body?.cognome, req.body?.deviceLabel);
      if (result.error) {
        return res.status(result.status).json({ ok: false, error: result.error, code: result.code, email: result.email });
      }
      return res.status(200).json({ ok: true, email: result.email, role: result.role });
    }

    const auth = await requireUser(req);
    if (auth.error) return res.status(auth.status).json({ ok: false, error: auth.error, code: auth.code });
    const actor = await actorRole(auth);
    if (actor !== "owner" && actor !== "pastor" && actor !== "collaborator") {
      return res.status(403).json({ ok: false, error: "Solo Ezio, il Pastore e i collaboratori possono gestire i membri." });
    }
    const lists = async () => ({
      readers: await listReaders(),
      members: await listMembers(auth),
      profiles: await listProfiles(),
      requests: await listRequests(),
      actorRole: actor,
    });

    if (action === "list") {
      return res.status(200).json({ ok: true, ...(await lists()) });
    }
    // Reset dispositivo: solo per i membri (un solo dispositivo).
    // Ezio, Pastore e collaboratori entrano da più dispositivi.
    if (action === "reset-device") {
      const target = String(req.body?.email || "").trim().toLowerCase();
      const member = (await listMembers(auth)).find((m) => m.email === target);
      if (!member) {
        return res.status(404).json({ ok: false, error: "Membro non trovato." });
      }
      if (!canResetDevice(actor, member.role)) {
        return res.status(409).json({ ok: false, error: "Entra da più dispositivi: il reset non serve." });
      }
      if (!member.deviceRegistered) {
        return res.status(409).json({
          ok: false,
          error: "Nessun dispositivo collegato: deve prima entrare nell’app; il primo accesso collegherà il suo dispositivo.",
        });
      }
    }
    const result = action === "approve"
      ? await approveReader(req.body?.email, auth.token)
      : action === "reject"
        ? await rejectReader(req.body?.email)
        : action === "add"
          ? await addReader(req.body?.email, auth.token)
          : action === "reset-device"
            ? await resetReaderDevice(req.body?.email)
            : action === "remove"
              ? await removeMember(auth, req.body?.email)
              : action === "remove-device"
                ? await removeMemberDevice(auth, req.body?.email, req.body?.deviceId)
              : action === "set-role"
                ? await setMemberRole(auth, req.body?.email, String(req.body?.role || ""), req.body?.enabled === true)
                : { error: "Operazione non valida.", status: 400 };
    if (result.error) return res.status(result.status).json({ ok: false, error: result.error });
    // Reset dispositivo: cancella subito anche le notifiche del
    // vecchio dispositivo. Rimozione e retrocessione le gestisce
    // già _reader.js dentro setMemberRole/removeMember.
    if (action === "reset-device") {
      await removePushForEmail(result.email).catch((e) => console.error("push cleanup:", e?.message || e));
    }
    return res.status(200).json({
      ok: true, email: result.email, emailSent: result.emailSent,
      role: result.role, enabled: result.enabled,
      ...(await lists()),
    });
  } catch (e) {
    console.error("reader-access:", e?.message || e);
    return res.status(500).json({ ok: false, error: "Accesso non verificato: riprova tra poco." });
  }
}
