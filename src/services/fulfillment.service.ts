
import { prisma } from "../lib/prisma";
import { getMikrotikProfile } from "./mikrotik-profile";
import { withOrderLock } from "./order-lock.service";
import { generateStructuredVoucherCode } from "../utils/voucher-code";

const PROVISIONING_TYPE = "CREATE_HOTSPOT_USER";

async function ensureVoucherForOrder(orderId: string) {
  const o = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      status: true,
      voucherId: true,
      package: { select: { id: true, code: true } },
    },
  });

  if (!o || o.voucherId) return;
  if (o.status !== "PAID" && o.status !== "FULFILLING") return;

  for (let attempt = 0; attempt < 20; attempt++) {
    const code = generateStructuredVoucherCode(o.package.code);

    const clash = await prisma.voucher.findFirst({
      where: { code: { equals: code, mode: "insensitive" } },
      select: { id: true },
    });

    if (clash) continue;

    await prisma.$transaction(async (tx) => {
      const voucher = await tx.voucher.create({
        data: {
          packageId: o.package.id,
          code,
          username: code,
          password: code,
          status: "RESERVED",
        },
      });

      const linked = await tx.order.updateMany({
        where: {
          id: o.id,
          voucherId: null,
          status: { in: ["PAID", "FULFILLING"] },
        },
        data: { voucherId: voucher.id },
      });

      if (linked.count !== 1) {
        throw new Error("ORDER_VOUCHER_LINK_FAILED");
      }
    });

    return;
  }

  throw new Error("VOUCHER_CODE_GENERATION_FAILED");
}

export async function fulfillOrder(orderId: string) {
  return withOrderLock(orderId, async () => {
    const preflightOrder = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        status: true,
        winningPaymentId: true,
      },
    });

    if (!preflightOrder) {
      throw new Error("ORDER_NOT_FOUND");
    }

    if (
      preflightOrder.status === "PAID" ||
      preflightOrder.status === "FULFILLING"
    ) {
      if (!preflightOrder.winningPaymentId) {
        throw new Error("WINNING_PAYMENT_NOT_FOUND");
      }

      const preflightPayment = await prisma.payment.findFirst({
        where: {
          id: preflightOrder.winningPaymentId,
          orderId: preflightOrder.id,
          status: "PAID",
        },
        select: { id: true },
      });

      if (!preflightPayment) {
        throw new Error("WINNING_PAYMENT_NOT_PAID");
      }
    }

    await ensureVoucherForOrder(orderId);

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        package: true,
        voucher: true,
      },
    });

    if (!order) {
      throw new Error("ORDER_NOT_FOUND");
    }

    if (order.status === "FULFILLED") {
      return {
        alreadyFulfilled: true,
        queued: false,
        order,
        voucher: order.voucher,
      };
    }

    if (order.status !== "PAID" && order.status !== "FULFILLING") {
      throw new Error(`ORDER_NOT_PAID: status saat ini ${order.status}`);
    }

    if (!order.voucher) {
      throw new Error("VOUCHER_NOT_FOUND");
    }

    if (order.winningPaymentId === null) {
      throw new Error("WINNING_PAYMENT_NOT_FOUND");
    }

    const paidPayment = await prisma.payment.findFirst({
      where: {
        id: order.winningPaymentId,
        orderId: order.id,
        status: "PAID",
      },
      select: { id: true },
    });

    if (!paidPayment) {
      throw new Error("WINNING_PAYMENT_NOT_PAID");
    }

    const voucher = await prisma.voucher.findFirst({
      where: {
        id: order.voucher.id,
        status: "RESERVED",
        order: { is: { id: order.id } },
      },
      select: { id: true },
    });

    if (!voucher) {
      throw new Error("VOUCHER_RESERVATION_INVALID");
    }

    const profile = getMikrotikProfile(order.package.code);
    const username = order.voucher.username;
    const password = order.voucher.password;

    const result = await prisma.$transaction(async (tx) => {
      if (order.status === "PAID") {
        const claimed = await tx.order.updateMany({
          where: {
            id: order.id,
            status: "PAID",
            voucherId: order.voucher!.id,
          },
          data: { status: "FULFILLING" },
        });

        if (claimed.count !== 1) {
          throw new Error("ORDER_FULFILLMENT_ALREADY_CLAIMED");
        }
      }

      const existingJob = await tx.provisioningJob.findUnique({
        where: {
          orderId_type: {
            orderId: order.id,
            type: PROVISIONING_TYPE,
          },
        },
      });

      if (existingJob?.status === "DONE") {
        throw new Error(
          "PROVISIONING_JOB_DONE_BUT_ORDER_NOT_FULFILLED"
        );
      }

      if (
        existingJob &&
        (
          existingJob.username !== username ||
          existingJob.password !== password ||
          existingJob.profile !== profile
        )
      ) {
        throw new Error("PROVISIONING_JOB_PAYLOAD_MISMATCH");
      }

      if (existingJob?.status === "FAILED") {
        await tx.provisioningJob.update({
          where: { id: existingJob.id },
          data: {
            status: "PENDING",
            attempts: 0,
            leaseUntil: null,
            leaseToken: null,
            result: null,
          },
        });
      } else if (!existingJob) {
        await tx.provisioningJob.create({
          data: {
            orderId: order.id,
            type: PROVISIONING_TYPE,
            username,
            password,
            profile,
            status: "PENDING",
          },
        });
      }
      const savedOrder = await tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: {
          package: true,
          voucher: true,
        },
      });

      const job = await tx.provisioningJob.findUniqueOrThrow({
        where: {
          orderId_type: {
            orderId: order.id,
            type: PROVISIONING_TYPE,
          },
        },
      });

      return { order: savedOrder, job };
    });

    return {
      alreadyFulfilled: false,
      queued: true,
      jobId: result.job.id,
      jobStatus: result.job.status,
      order: result.order,
      voucher: result.order.voucher,
    };
  });
}
