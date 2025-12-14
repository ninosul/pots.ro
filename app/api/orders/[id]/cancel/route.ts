import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { orders, auditLogs } from '@/db/schema/core';
import { eq } from 'drizzle-orm';
import { validateCancellationRequest } from '@/lib/returns/policy';
import { logWebhook } from '@/lib/webhook-logging';

/**
 * POST /api/orders/[id]/cancel
 * Anulare comandă de la admin (doar pentru PENDING|PAID neexpediate)
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: orderId } = await params;
    const body = await request.json();
    
    const { reason } = body;

    if (!reason) {
      return NextResponse.json({
        success: false,
        error: 'Motivul anulării este obligatoriu'
      }, { status: 400 });
    }

    // TODO: Verifică autentificarea admin
    // const user = await getCurrentUser(request);
    // if (!user || user.role !== 'admin') {
    //   return NextResponse.json({ error: 'Acces interzis' }, { status: 403 });
    // }

    console.log(`❌ Anulez comanda ${orderId} (motiv: ${reason})`);

    // Găsește comanda
    const order = await db.query.orders.findFirst({
      where: eq(orders.id, orderId)
    });

    if (!order) {
      return NextResponse.json({
        success: false,
        error: 'Comanda nu a fost găsită'
      }, { status: 404 });
    }

    // Validează cererea de anulare
    const validation = validateCancellationRequest(order);
    
    if (!validation.valid) {
      return NextResponse.json({
        success: false,
        error: validation.reason,
        policyViolations: validation.policyViolations
      }, { status: 400 });
    }

    // Actualizează status-ul comenzii
    await db.update(orders)
      .set({ 
        status: 'canceled',
        canceledReason: reason,
        updatedAt: new Date()
      })
      .where(eq(orders.id, orderId));

    // Înregistrează în audit log
    await db.insert(auditLogs).values({
      orderId: orderId,
      actorId: 'admin', // TODO: user.id
      actorRole: 'admin',
      action: 'cancel_order',
      meta: {
        reason,
        canceledAt: new Date().toISOString(),
        originalStatus: order.status
      }
    });

    // Log webhook
    await logWebhook({
      source: 'orders',
      ref: orderId,
      payload: { action: 'cancel_order', reason },
      result: 'ok'
    });

    console.log(`✅ Comanda ${orderId} a fost anulată`);

    return NextResponse.json({
      success: true,
      orderId,
      status: 'canceled',
      reason,
      message: 'Comanda a fost anulată cu succes'
    });
  } catch (error) {
    console.error('Eroare la anularea comenzii:', error);
    
    const errorMessage = error instanceof Error ? error.message : 'Eroare necunoscută';
    
    return NextResponse.json({
      success: false,
      error: errorMessage
    }, { status: 500 });
  }
}