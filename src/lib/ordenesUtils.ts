import { prisma } from "./prisma";

// ─────────────────────────────────────────────────────────────────────────────
// Emisión de órdenes de compra.
//
// ── Cuándo nace una OC ─────────────────────────────────────────────────────
// Cuando el proveedor TERMINÓ de responder: no le queda ninguna asignación
// "Pendiente" en la licitación. Y lleva SOLO lo que quedó firme: "Confirmado"
// (lo aceptó el proveedor) o "Aprobado" (lo dio por bueno el comprador: vía
// rápida o "dar por validadas"). Lo rechazado nunca entra.
//
// Antes la OC nacía en el PRIMER "Confirmar" del proveedor y se llevaba TODO lo
// suyo, incluido lo que aún no respondía y lo que después rechazaba: se le
// emitía una OC por material que acababa de rechazar.
//
// ── Qué la hace idempotente ────────────────────────────────────────────────
// La unidad es la ASIGNACIÓN, no el par (licitación, proveedor): cada
// asignación entra a lo más en una línea de OC (OrdenCompraLinea.asignacionId
// es @unique). Una llamada emite una OC con las asignaciones firmes que todavía
// no están en ninguna; si no queda ninguna, no hace nada. Por eso se puede
// llamar desde varios lugares (la última respuesta del proveedor, "dar por
// validadas", finalizar) sin duplicar.
//
// Consecuencia deliberada: si a un proveedor que ya tiene OC se le asigna algo
// más después (una reasignación de un material que otro rechazó), al responder
// recibe una SEGUNDA OC con eso, en vez de que se le cambie el contenido a la
// que ya tiene o de que el material se quede sin OC en silencio.
// ─────────────────────────────────────────────────────────────────────────────

/** Estatus que entran a una OC. */
export const ESTATUS_EMITIBLES = ["Confirmado", "Aprobado"] as const;
const ESTATUS_PENDIENTE = "Pendiente";

/**
 * Siguiente número de OC, de la secuencia de la base. Nunca por conteo: con
 * OC borradas (el demo se limpió) el conteo caía en un número que ya existía,
 * y dos emisiones simultáneas sacaban el mismo. La secuencia es atómica.
 * La crea scripts/sql/oc_numero_secuencia_01_aplicar.sql, arrancando después
 * del mayor número existente.
 */
async function siguienteNumeroOC(): Promise<string> {
  const filas = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT nextval('"OrdenCompra_numero_seq"') AS n
  `;
  return `OC-${String(filas[0].n).padStart(4, "0")}`;
}

/**
 * Emite las OC que correspondan en una licitación: una por proveedor que ya
 * terminó de responder y tiene asignaciones firmes sin OC. `soloProveedorId`
 * acota a un proveedor (la llama así su propia respuesta).
 */
export async function crearOrdenesCompraParaLicitacion(
  licitacionId: string,
  soloProveedorId?: string
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = prisma as any;

  const asignaciones = await prisma.asignacionMaterial.findMany({
    where: { licitacionId, ...(soloProveedorId ? { proveedorId: soloProveedorId } : {}) },
    include: {
      licitacionItem: {
        include: {
          producto: { select: { nombre: true, unidadMedida: true } },
          // Para el snapshot grupoNombre/grupoDomicilio de la línea.
          grupo: { select: { nombre: true, domicilio: true } },
        },
      },
      // ¿Ya está en alguna OC? Es lo que hace idempotente la emisión.
      lineas: { select: { id: true } },
    },
    // De aquí sale el orden de las LÍNEAS de la orden de compra: se crean en
    // este orden y las pantallas y el PDF las leen igual. Por partida
    // (posicion) y, dentro de una partida repartida entre proveedores, por
    // lugar del ganador.
    orderBy: [{ licitacionItem: { posicion: "asc" } }, { orden: "asc" }],
  });

  if (asignaciones.length === 0) return;

  // Marca de producto similar de la OFERTA que origino cada asignacion.
  // AsignacionMaterial guarda (licitacionItemId, proveedorId, ronda), que es
  // exactamente la clave unica de OfertaItem, asi que la oferta siempre es
  // recuperable. Se copia a la linea porque la OC es un documento: congela
  // lo que se compro, igual que ya congela productoNombre y precioUnitario.
  const claveOferta = (
    licitacionItemId: string,
    proveedorId: string,
    ronda: number
  ) => `${licitacionItemId}:${proveedorId}:${ronda}`;
  const ofertasOrigen = await prisma.ofertaItem.findMany({
    where: {
      licitacionItemId: { in: asignaciones.map((a) => a.licitacionItemId) },
    },
    select: {
      licitacionItemId: true,
      proveedorId: true,
      ronda: true,
      esProductoSimilar: true,
      productoSimilarDetalle: true,
    },
  });
  const similarPorClave = new Map(
    ofertasOrigen.map((o) => [
      claveOferta(o.licitacionItemId, o.proveedorId, o.ronda),
      o,
    ])
  );

  const licitacion = await prisma.licitacion.findUnique({
    where: { id: licitacionId },
    select: { clienteId: true },
  });
  if (!licitacion) return;

  // Group by proveedor
  const byProveedor = new Map<string, typeof asignaciones>();
  for (const a of asignaciones) {
    if (!byProveedor.has(a.proveedorId)) byProveedor.set(a.proveedorId, []);
    byProveedor.get(a.proveedorId)!.push(a);
  }

  for (const [proveedorId, todas] of byProveedor) {
    // Aún no termina de responder: su OC espera a la última respuesta (o a que
    // el comprador dé por validadas las pendientes).
    if (todas.some((a) => a.estatusProveedor === ESTATUS_PENDIENTE)) continue;

    const lineas = todas.filter(
      (a) =>
        (ESTATUS_EMITIBLES as readonly string[]).includes(a.estatusProveedor) &&
        a.lineas.length === 0
    );
    // Nada firme sin OC: rechazó todo, o ya se le emitió lo que tenía.
    if (lineas.length === 0) continue;

    const numero = await siguienteNumeroOC();

    const fechaMs = lineas
      .map((l: any) => (l.fechaEstimadaProveedor ?? l.fechaObjetivo)?.getTime())
      .filter((t: any): t is number => t !== undefined);
    const fechaEstimadaEntrega = fechaMs.length > 0 ? new Date(Math.max(...fechaMs)) : null;

    try {
      await db.ordenCompra.create({
        data: {
          numero,
          licitacionId,
          proveedorId,
          clienteId: licitacion.clienteId,
          estado: "Pendiente",
          fechaEstimadaEntrega,
          fechaPendiente: new Date(),
          lineas: {
            create: lineas.map((a: any) => ({
              asignacionId: a.id,
              productoNombre: a.licitacionItem.producto.nombre,
              // Ausente (reasignacion manual con otra ronda, filas antiguas) cae
              // a "no es similar": el lado seguro es no inventar una marca.
              esProductoSimilar:
                similarPorClave.get(
                  claveOferta(a.licitacionItemId, a.proveedorId, a.ronda)
                )?.esProductoSimilar ?? false,
              productoSimilarDetalle:
                similarPorClave.get(
                  claveOferta(a.licitacionItemId, a.proveedorId, a.ronda)
                )?.productoSimilarDetalle ?? null,
              cantidad: a.cantidadAsignada,
              unidadMedida: a.licitacionItem.producto.unidadMedida,
              precioUnitario: a.precioUnitario,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              moneda: (a as any).moneda ?? "MXN",
              fechaEntregaObjetivo: a.fechaObjetivo,
              fechaEstimadaProveedor: a.fechaEstimadaProveedor,
              subtotal: a.cantidadAsignada * a.precioUnitario,
              // Snapshot del sitio de entrega, como productoNombre: la OC congela
              // a dónde iba cada línea aunque después se edite o quite el grupo.
              // null = la partida no tenía grupo. Un domicilio vacío se guarda
              // como null, no como "".
              grupoNombre: a.licitacionItem.grupo?.nombre ?? null,
              grupoDomicilio: a.licitacionItem.grupo?.domicilio?.trim() || null,
            })),
          },
        },
      });
    } catch (error) {
      // Dos emisiones a la vez (la última respuesta en dos pestañas, o el
      // comprador finalizando mientras el proveedor responde): las dos vieron
      // las mismas asignaciones sin OC, y la base deja pasar solo a la
      // primera, porque cada asignación entra a UNA línea (asignacionId
      // @unique). La OC ya existe, que es justo lo que se quería: no es un
      // error para quien llegó segundo. El número de secuencia que tomó se
      // pierde (queda un hueco); un número repetido sería peor.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if ((error as any)?.code === "P2002") {
        console.warn(
          `OC de licitación ${licitacionId} / proveedor ${proveedorId}: otra emisión simultánea ya la creó (${numero} sin usar).`
        );
        continue;
      }
      throw error;
    }
  }
}
