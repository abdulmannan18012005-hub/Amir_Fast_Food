export type OrderStatus = 'received' | 'preparing' | 'out_for_delivery' | 'delivered' | 'canceled';

export const ORDER_STATUSES: OrderStatus[] = ['received', 'preparing', 'out_for_delivery', 'delivered', 'canceled'];

const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  received: ['preparing', 'out_for_delivery', 'canceled'],
  preparing: ['out_for_delivery', 'canceled'],
  out_for_delivery: ['delivered', 'canceled'],
  delivered: [],
  canceled: [],
};

export function isValidTransition(from: OrderStatus, to: OrderStatus): boolean {
  return Boolean(ALLOWED_TRANSITIONS[from]?.includes(to));
}
