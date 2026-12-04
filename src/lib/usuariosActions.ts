"use server";

import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { prisma } from "./prisma";
import { exigirAdminSesion } from "./compradorSessionSegura";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any;

// ── Tipos ──────────────────────────────────────────────────────────────────────

type UsuarioInput = {
  nombre: string;
  apellido: string;
  email: string;
  password?: string | null;
  microsoftId?: string | null;
  rolId: string;
  activo?: boolean;
};

type PermisoInput = {
  modulo: string;
  ver: boolean;
  crear: boolean;
  editar: boolean;
  eliminar: boolean;
};

type RolInput = {
  nombre: string;
  descripcion?: string | null;
  permisos: PermisoInput[];
};

// ── Contraseñas ────────────────────────────────────────────────────────────────

/** Mismo costo que proveedorAccesoActions y cambiar-password. */
const COSTO_BCRYPT = 12;

/** Hash bcrypt de la contraseña capturada, o null si viene vacía. */
async function hashearPassword(password: string | null | undefined): Promise<string | null> {
  const limpia = password?.trim();
  return limpia ? bcrypt.hash(limpia, COSTO_BCRYPT) : null;
}

/**
 * Qué hacer con la contraseña al EDITAR un usuario. La pantalla dice "dejar
 * vacío para no cambiar", pero manda `null` cuando el campo queda vacío, y
 * antes eso BORRABA la contraseña: editarle el nombre o el rol a un usuario
 * con contraseña lo dejaba sin poder entrar. Ahora:
 *   - Contraseña nueva → se hashea y se marca primerAcceso (es temporal, igual
 *     que el restablecimiento de proveedorAccesoActions).
 *   - Vacía, y el usuario queda con acceso Microsoft → se quita la contraseña
 *     (lo que ya hacía al pasar a Microsoft).
 *   - Vacía en cualquier otro caso → no se toca.
 */
async function cambioDePassword(
  datos: Partial<UsuarioInput>
): Promise<{ password?: string | null; primerAcceso?: boolean }> {
  const nueva = await hashearPassword(datos.password);
  if (nueva) return { password: nueva, primerAcceso: true };
  if (datos.microsoftId?.trim()) return { password: null };
  return {};
}

// ── Usuarios ───────────────────────────────────────────────────────────────────

export async function crearUsuarioAction(
  clienteId: string,
  datos: UsuarioInput
): Promise<{ ok: boolean; error?: string }> {
  // Solo un ADMINISTRADOR, en las seis acciones de este archivo: quien crea o
  // edita usuarios y roles puede darse cualquier poder. Va FUERA del try a
  // propósito: un rechazo no se disfraza de "error al guardar", se lanza.
  await exigirAdminSesion();
  try {
    await db.usuario.create({
      data: {
        nombre: datos.nombre.trim(),
        apellido: datos.apellido.trim(),
        email: datos.email.trim().toLowerCase(),
        // Hasheada con bcrypt, igual que el resto (proveedorAccesoActions,
        // cambiar-password). Antes se guardaba en TEXTO PLANO, y como el login
        // compara con bcrypt, además la cuenta no podía entrar con ella.
        // primerAcceso queda en su default (true): es temporal y se cambia al
        // primer ingreso.
        password: await hashearPassword(datos.password),
        microsoftId: datos.microsoftId?.trim() || null,
        rolId: datos.rolId,
        activo: datos.activo ?? true,
        clienteId,
      },
    });
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e: unknown) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((e as any)?.code === "P2002") return { ok: false, error: "Ya existe un usuario con ese email." };
    return { ok: false, error: "Error al crear el usuario." };
  }
}

export async function actualizarUsuarioAction(
  id: string,
  datos: Partial<UsuarioInput>
): Promise<{ ok: boolean; error?: string }> {
  await exigirAdminSesion();
  try {
    await db.usuario.update({
      where: { id },
      data: {
        ...(datos.nombre !== undefined ? { nombre: datos.nombre.trim() } : {}),
        ...(datos.apellido !== undefined ? { apellido: datos.apellido.trim() } : {}),
        ...(datos.email !== undefined ? { email: datos.email.trim().toLowerCase() } : {}),
        ...(await cambioDePassword(datos)),
        ...(datos.microsoftId !== undefined ? { microsoftId: datos.microsoftId?.trim() || null } : {}),
        ...(datos.rolId !== undefined ? { rolId: datos.rolId } : {}),
        ...(datos.activo !== undefined ? { activo: datos.activo } : {}),
      },
    });
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e: unknown) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((e as any)?.code === "P2002") return { ok: false, error: "Ya existe un usuario con ese email." };
    return { ok: false, error: "Error al actualizar." };
  }
}

export async function toggleActivoUsuarioAction(id: string, activo: boolean): Promise<{ ok: boolean }> {
  await exigirAdminSesion();
  await db.usuario.update({ where: { id }, data: { activo } });
  revalidatePath("/", "layout");
  return { ok: true };
}

// ── Roles ──────────────────────────────────────────────────────────────────────

export async function crearRolAction(
  clienteId: string,
  datos: RolInput
): Promise<{ ok: boolean; error?: string }> {
  await exigirAdminSesion();
  try {
    const rol = await db.rol.create({
      data: {
        nombre: datos.nombre.trim(),
        descripcion: datos.descripcion?.trim() || null,
        esAdmin: false,
        clienteId,
      },
    });
    for (const p of datos.permisos) {
      await db.rolPermiso.create({
        data: { rolId: rol.id, modulo: p.modulo, ver: p.ver, crear: p.crear, editar: p.editar, eliminar: p.eliminar },
      });
    }
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e: unknown) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((e as any)?.code === "P2002") return { ok: false, error: "Ya existe un rol con ese nombre." };
    return { ok: false, error: "Error al crear el rol." };
  }
}

export async function actualizarRolAction(
  id: string,
  datos: RolInput
): Promise<{ ok: boolean; error?: string }> {
  await exigirAdminSesion();
  try {
    await db.rol.update({
      where: { id },
      data: {
        nombre: datos.nombre.trim(),
        descripcion: datos.descripcion?.trim() || null,
      },
    });
    for (const p of datos.permisos) {
      await db.rolPermiso.upsert({
        where: { rolId_modulo: { rolId: id, modulo: p.modulo } },
        update: { ver: p.ver, crear: p.crear, editar: p.editar, eliminar: p.eliminar },
        create: { rolId: id, modulo: p.modulo, ver: p.ver, crear: p.crear, editar: p.editar, eliminar: p.eliminar },
      });
    }
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e: unknown) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((e as any)?.code === "P2002") return { ok: false, error: "Ya existe un rol con ese nombre." };
    return { ok: false, error: "Error al actualizar." };
  }
}

export async function eliminarRolAction(id: string): Promise<{ ok: boolean; error?: string }> {
  await exigirAdminSesion();
  const count: number = await db.usuario.count({ where: { rolId: id } });
  if (count > 0) {
    return {
      ok: false,
      error: `No se puede eliminar, hay ${count} usuario${count !== 1 ? "s" : ""} con este rol.`,
    };
  }
  await db.rolPermiso.deleteMany({ where: { rolId: id } });
  await db.rol.delete({ where: { id } });
  revalidatePath("/", "layout");
  return { ok: true };
}
