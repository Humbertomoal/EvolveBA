import { notFound } from "next/navigation";
import { CODIGO_CLIENTE_SIN_ESPECIFICAR } from "@/src/lib/getClienteByCodigo";
import { getCompradorSesionSegura } from "@/src/lib/compradorSessionSegura";
import { getUsuarios, getRoles } from "@/src/lib/getUsuarios";
import { ensureUsuariosSeed } from "@/src/lib/usuariosSeed";
import UsuariosView from "./_components/UsuariosView";

export default async function UsuariosPage({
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

  const [usuarios, roles] = await Promise.all([
    getUsuarios(clienteId),
    getRoles(clienteId),
  ]);

  return (
    <UsuariosView
      usuarios={usuarios}
      roles={roles}
      clienteId={clienteId}
      basePath={basePath}
    />
  );
}
