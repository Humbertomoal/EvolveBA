"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/src/lib/prisma";
import {
  registrarCambioEstado,
  ESTADO_ESPERANDO_DECISION,
} from "@/src/lib/estadoLog";
import { exigirCompradorSesion } from "@/src/lib/compradorSessionSegura";
import {
  esCapturaValida,
  estadoSinCosto,
  flagsDeEstado,
  type EstadoPartida,
} from "@/src/lib/ofertaValida";

export type OfertaManual = {
  licitacionItemId: string;
  proveedorId: string;
  precioUnitario: number;
  cantidadDisponible: number;
  fechaEstimadaEntrega: string | null;
  /**
   * Estado de la partida, igual que en el formulario del proveedor. Hasta ahora
   * la captura manual no lo tenía: el comprador que capturaba por teléfono no
   * podía expresar "no dispongo" —y menos "no aplica"—, así que esas respuestas
   * se perdían o acababan como un 0 crudo, que es exactamente el dato ambiguo
   * que el tercer estado viene a eliminar.
   */
  estado: EstadoPartida;
};

export type FechaRequeridaManual = {
  licitacionItemId: string;
  fechaEntrega: string | null;
};

async function upsertOfertas(ofertas: OfertaManual[]) {
  for (const o of ofertas) {
    const noDispone = o.estado === "no_dispongo";
    const sinCosto = estadoSinCosto(o.estado);

    // Fila en blanco: ni precio, ni cantidad, ni estado declarado. No es una
    // respuesta, es que el comprador no capturó nada para ese proveedor.
    // "No dispongo" y "no aplica" SÍ son respuestas y por eso se guardan.
    if (!sinCosto && o.precioUnitario <= 0 && o.cantidadDisponible <= 0) continue;

    // Misma validación que la del proveedor: un 0 sin marca no entra. Es la
    // guarda que impide que la captura manual se vuelva la puerta de atrás por
    // la que regresan los ceros ambiguos.
    if (!esCapturaValida({ ...o, ...flagsDeEstado(o.estado) })) continue;

    // Mismas reglas de normalización que ofertasActions: el precio se anula en
    // los dos estados sin costo; la cantidad y la fecha SOLO en "no dispongo",
    // porque quien marca "no aplica" sí va a surtir la partida y necesita
    // cantidad para poder ganarla.
    const fechaEstimadaEntrega =
      noDispone || !o.fechaEstimadaEntrega
        ? null
        : new Date(o.fechaEstimadaEntrega);
    const datos = {
      precioUnitario: sinCosto ? 0 : o.precioUnitario,
      cantidadDisponible: noDispone ? 0 : o.cantidadDisponible,
      ...flagsDeEstado(o.estado),
      fechaEstimadaEntrega,
    };

    await prisma.ofertaItem.upsert({
      where: {
        licitacionItemId_proveedorId_ronda: {
          licitacionItemId: o.licitacionItemId,
          proveedorId: o.proveedorId,
          ronda: 1,
        },
      },
      create: {
        licitacionItemId: o.licitacionItemId,
        proveedorId: o.proveedorId,
        ronda: 1,
        puedeCumplirFecha: true,
        ...datos,
      },
      update: datos,
    });
  }
}

async function actualizarFechasRequeridas(fechas: FechaRequeridaManual[]) {
  for (const f of fechas) {
    await prisma.licitacionItem.update({
      where: { id: f.licitacionItemId },
      data: { fechaEntrega: f.fechaEntrega ? new Date(f.fechaEntrega) : null },
    });
  }
}

/**
 * Todas las partidas que llegan (ofertas y fechas) deben ser de ESTA
 * licitación. Sin esto, el `licitacionId` del argumento solo decidía qué
 * pantalla refrescar y qué licitación cerrar, mientras que las ofertas se
 * escribían en las partidas que dijera el cliente, de la licitación que fuera.
 * Lanza: una partida ajena no la produce la pantalla, alguien armó la llamada.
 */
async function exigirPartidasDeLicitacion(
  licitacionId: string,
  ofertas: OfertaManual[],
  fechasRequeridas: FechaRequeridaManual[]
): Promise<void> {
  const ids = [
    ...new Set([
      ...ofertas.map((o) => o.licitacionItemId),
      ...fechasRequeridas.map((f) => f.licitacionItemId),
    ]),
  ];
  if (ids.length === 0) return;
  const propias = await prisma.licitacionItem.count({
    where: { id: { in: ids }, licitacionId },
  });
  if (propias !== ids.length) {
    throw new Error("No autorizado: hay partidas que no son de esta licitación.");
  }
}

export async function guardarAvanceCapturaAction(
  licitacionId: string,
  ofertas: OfertaManual[],
  fechasRequeridas: FechaRequeridaManual[],
  basePath: string
): Promise<void> {
  // La captura manual la hace el COMPRADOR (cotización por teléfono) a nombre
  // de los proveedores. Sin esta guarda, cualquier sesión —un proveedor—
  // podía escribir ofertas a nombre de sus competidores.
  await exigirCompradorSesion();
  await exigirPartidasDeLicitacion(licitacionId, ofertas, fechasRequeridas);
  await Promise.all([upsertOfertas(ofertas), actualizarFechasRequeridas(fechasRequeridas)]);
  revalidatePath(
    `${basePath}/comprador/licitaciones-proceso/${licitacionId}/captura-manual`
  );
}

export async function finalizarCapturaManualAction(
  licitacionId: string,
  ofertas: OfertaManual[],
  fechasRequeridas: FechaRequeridaManual[],
  basePath: string
): Promise<void> {
  // Además de escribir ofertas, CIERRA la licitación: misma guarda.
  const sesion = await exigirCompradorSesion();
  await exigirPartidasDeLicitacion(licitacionId, ofertas, fechasRequeridas);
  await Promise.all([upsertOfertas(ofertas), actualizarFechasRequeridas(fechasRequeridas)]);

  const anterior = await prisma.licitacion.findUnique({
    where: { id: licitacionId },
    select: { estado: true, esperandoDecision: true },
  });

  await prisma.licitacion.update({
    where: { id: licitacionId },
    data: { estado: "Cerrada", fechaCerrada: new Date() },
  });

  const estadoAnterior = anterior?.esperandoDecision
    ? ESTADO_ESPERANDO_DECISION
    : anterior?.estado ?? null;
  await registrarCambioEstado(
    licitacionId,
    estadoAnterior,
    "Cerrada",
    // Quién cerró: el usuario de la sesión ya verificada.
    sesion.usuarioId
  );

  revalidatePath(`${basePath}/comprador/licitaciones-proceso`);
  revalidatePath(`${basePath}/comprador/seleccion-proveedores`);
}
