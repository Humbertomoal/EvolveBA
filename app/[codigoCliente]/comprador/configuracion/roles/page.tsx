import { notFound } from "next/navigation";
import { CODIGO_CLIENTE_SIN_ESPECIFICAR } from "@/src/lib/getClienteByCodigo";
import { getCompradorSesionSegura } from "@/src/lib/compradorSessionSegura";
import { getRoles } from "@/src/lib/getUsuarios";
import { ensureUsuariosSeed } from "@/src/lib/usuariosSeed";
import RolesView from "./_components/RolesView";

export default async function RolesPage({
  params,
}: {
  params: Promise<{ codigoCliente: string }>;
}) {
  // Solo ADMINISTRADOR, igual que sus acciones (exigirAdminSesion). Va antes
  // de todo: la página lista usuarios y corre ensureUsuariosSeed, que ESCRIBE.
  // 404 y no un aviso: para quien no es admin, la página no existe.
  if (!(await getCompradorSesionSegura())?.esAdmin) notFound();

  const { codigoCliente } = await params;
  const basePath =
    codigoCliente === CODIGO_CLIENTE_SIN_ESPECIFICAR ? "" : `/${codigoCliente}`;
  const clienteId = "default";

  try {
    await ensureUsuariosSeed(clienteId);
  } catch {
    // Migration not yet applied — seed skipped
  }

  const roles = await getRoles(clienteId);

  return <RolesView roles={roles} clienteId={clienteId} basePath={basePath} />;
}
