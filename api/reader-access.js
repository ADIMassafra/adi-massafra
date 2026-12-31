import {
  addReader, approveReader, checkReaderAccess, isCollaborator, listMembers, listProfiles, listReaders, listRequests, rejectReader, removeReader, requireUser,
  resetReaderDevice, saveOwnProfile, signUpReader,
} from "./_reader.js";
import { removePushForEmail } from "./_push.js";

// Accesso membri: una sola email autorizzata e un solo dispositivo
// per membro. Proprietario e collaboratori gestiscono i membri ed entrano
// con lo stesso account e possono usare più dispositivi.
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
      const access = await checkReaderAccess(req, req.body?.deviceId, req.body?.claimDevice === true);
      if (access.error) {
        return res.status(access.status).json({ ok: false, error: access.error, code: access.code, email: access.email });
      }
      return res.status(200).json({ ok: true, email: access.email, role: access.role });
    }
    if (action === "save-profile") {
      const result = await saveOwnProfile(req, req.body?.deviceId, req.body?.nome, req.body?.cognome);
      if (result.error) {
        return res.status(result.status).json({ ok: false, error: result.error, code: result.code, email: result.email });
      }
      return res.status(200).json({ ok: true, email: result.email, role: result.role });
    }

    const auth = await requireUser(req);
    if (auth.error) return res.status(auth.status).json({ ok: false, error: auth.error, code: auth.code });
    if (!auth.isOwner && !(await isCollaborator(auth.email, auth.token))) return res.status(403).json({ ok: false, error: "Solo il proprietario e i collaboratori possono gestire i membri." });

    if (action === "list") {
      return res.status(200).json({ ok: true, readers: await listReaders(), members: await listMembers(auth), profiles: await listProfiles(), requests: await listRequests() });
    }
    // Reset dispositivo e rimozione da membro valgono solo per i
    // lettori: proprietario e collaboratori non si toccano da qui
    // (un collaboratore lo revoca solo il proprietario).
    if (action === "remove" || action === "reset-device") {
      const target = String(req.body?.email || "").trim().toLowerCase();
      const member = (await listMembers(auth)).find((m) => m.email === target);
      if (member && member.role !== "reader") {
        return res.status(409).json({ ok: false, error: member.role === "owner"
          ? "Il proprietario non si può rimuovere né resettare."
          : "È un collaboratore: lo può revocare solo il proprietario, da Collaboratori autorizzati." });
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
          ? await removeReader(req.body?.email)
          : { error: "Operazione non valida.", status: 400 };
    if (result.error) return res.status(result.status).json({ ok: false, error: result.error });
    // Rimozione membro o reset dispositivo: cancella subito anche
    // le notifiche del vecchio dispositivo, senza aspettare un invio.
    if (action === "remove" || action === "reset-device") {
      await removePushForEmail(result.email).catch((e) => console.error("push cleanup:", e?.message || e));
    }
    return res.status(200).json({
      ok: true, email: result.email, emailSent: result.emailSent,
      readers: await listReaders(), members: await listMembers(auth), profiles: await listProfiles(), requests: await listRequests(),
    });
  } catch (e) {
    console.error("reader-access:", e?.message || e);
    return res.status(500).json({ ok: false, error: "Accesso non verificato: riprova tra poco." });
  }
}
