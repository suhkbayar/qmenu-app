import { useEffect, useState } from 'react';
import { useApolloClient, useQuery } from '@apollo/client';
import { TYPE } from '@/src/constants';
import { subscribeNetwork } from '@/src/lib/network';
import { useSessionStore } from '@/src/features/session/sessionStore';
import { GET_TABLET_ORDERS } from '@/src/graphql/queries';
import { ON_UPDATED_ORDER } from '@/src/graphql/subscriptions';
import { getPayload } from '@/src/providers/auth';
import { IOrder, IOrderItem } from '@/src/types';
import { orderProgress } from './orderStatus';

const FINISHED = ['DELIVERED', 'COMPLETED'];

/** Still owes something: not paid (e.g. the guest chose to pay at the cashier), not cancelled. */
export const isUnpaid = (order: IOrder) =>
  order.paymentState !== 'PAID' && !order.cancelledAt && (order.debtAmount ?? 0) > 0;

/** Another table's order that sent us a gift: listed for the gifted dishes only, and never ours to pay. */
export const isReceivedGift = (order: IOrder, ownTableId?: string) =>
  !!ownTableId && !!order.table?.id && order.table.id !== ownTableId;

// The states the server still takes a new round in (ADDABLE_ORDER_STATES in customer-service)
const ADDABLE = ['NEW', 'ACCEPTED', 'PREPARING', 'PREPARED', 'DELIVERED'];

/**
 * The order a new round goes onto: this table's eat-in order, still open and not paid yet. Once it's
 * paid its eBarimt is issued, and items added after that would never be on one, so a new order starts.
 */
export const findOpenOrder = (orders: IOrder[], ownTableId?: string) =>
  orders.find(
    (order) =>
      !isReceivedGift(order, ownTableId) &&
      order.type === TYPE.DINIG &&
      ADDABLE.includes(order.state) &&
      !order.cancelledAt &&
      order.paymentState !== 'PAID' &&
      !order.vatBillId,
  );

/** An order's items (returned ones left out) by when they were added, the latest first. */
export const itemsByTime = (items: IOrderItem[]) => {
  const addedAt = (item: IOrderItem) => new Date(item.createdAt ?? 0).getTime();
  return items.filter((item) => item.state !== 'RETURN').sort((a, b) => addedAt(b) - addedAt(a));
};

/**
 * This table's recent orders. Fetched when the menu opens and refetched after ordering or paying,
 * and when the server reports a change (useOrderUpdates). No polling, so 600 tablets don't keep
 * hitting the server.
 *
 * Only the order bar, always on screen, passes `fresh` and asks the server when it appears. The
 * rest read what it loaded: the order sheet would otherwise ask again every time it slides in, and
 * redraw as the answer arrived. `cacheOnly` never asks, not even with nothing loaded (the
 * screensaver, which comes and goes all the time).
 */
export const useTableOrders = ({ fresh = false, cacheOnly = false }: { fresh?: boolean; cacheOnly?: boolean } = {}) => {
  const { data, loading, refetch } = useQuery(GET_TABLET_ORDERS, {
    variables: { limit: 10 },
    fetchPolicy: cacheOnly ? 'cache-only' : fresh ? 'cache-and-network' : 'cache-first',
  });
  const ownTableId = useSessionStore((s) => s.participant?.table?.id);
  const orders: IOrder[] = data?.getTabletOrders ?? [];
  // Another table's order that sent us a gift isn't ours: not listed, counted or paid here (the gift
  // itself is announced when it's sent)
  const ours = orders.filter((order) => !isReceivedGift(order, ownTableId));
  const unpaid = ours.filter(isUnpaid);
  // The guests at the table now: what's still being made, or still to pay. Earlier guests' orders,
  // delivered and paid, aren't theirs to see here.
  const isCurrent = (order: IOrder) => !order.cancelledAt && (!FINISHED.includes(order.state) || isUnpaid(order));
  const active = ours.filter(isCurrent);
  // Of our orders not at the table yet, the one furthest behind: what the guests are waiting for
  const coming = active
    .filter((order) => orderProgress(order.state) < 3)
    .sort((a, b) => orderProgress(a.state) - orderProgress(b.state))[0];

  return {
    /** Today's orders at this table, earlier guests' included: the order history */
    orders,
    /** The current guests' own orders: Захиалсан in the order panel */
    current: active,
    ownTableId,
    loading,
    refetch,
    /** What's left to pay across this table's own orders */
    due: unpaid.reduce((sum, order) => sum + (order.debtAmount ?? 0), 0),
    /** The order Pay opens: the oldest unpaid one (newest come first), then the next */
    toPay: unpaid.at(-1),
    /** Where the order still on its way is (its state), for the order bar; none once all is served */
    comingState: coming?.state,
    /** Items on our orders still in the kitchen or not yet paid: the order bar shows while there are any */
    activeItems: active.reduce(
      (sum, order) => sum + order.items.reduce((n, item) => (item.state === 'RETURN' ? n : n + item.quantity), 0),
      0,
    ),
  };
};

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;

/**
 * Refreshes this table's orders when the server reports a change to one of them (staff accepted it,
 * closed it, took payment at the till), so the open order and the badge don't outlive the bill. Used
 * once, by the menu screen.
 *
 * Tablets stay on all day, so a dropped connection mustn't end the updates: the subscription
 * reconnects with backoff, and again when the network comes back, each time loading the orders
 * afresh for whatever changed while it was down.
 */
export const useOrderUpdates = () => {
  const apollo = useApolloClient();
  const [customerId, setCustomerId] = useState<string | null>(null);

  useEffect(() => {
    getPayload().then((payload) => setCustomerId(payload?.sub ?? null));
  }, []);

  useEffect(() => {
    if (!customerId) return;
    let subscription: { unsubscribe: () => void } | undefined;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let stopped = false;
    let dropped = false;

    // A burst of changes (accepted, printed, paid) refetches once
    const refresh = () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        apollo.refetchQueries({ include: [GET_TABLET_ORDERS] }).catch(() => {});
      }, 1000);
    };

    const connect = () => {
      dropped = false;
      subscription?.unsubscribe();
      subscription = apollo.subscribe({ query: ON_UPDATED_ORDER, variables: { customer: customerId } }).subscribe({
        next: () => {
          failures = 0;
          refresh();
        },
        error: () => {
          if (stopped) return;
          dropped = true;
          clearTimeout(retry);
          retry = setTimeout(connect, Math.min(RECONNECT_BASE_MS * 2 ** failures++, RECONNECT_MAX_MS));
        },
      });
    };

    connect();
    // Back online: reconnect now rather than at the next retry, and catch up on what was missed
    const unsubscribeNetwork = subscribeNetwork((offline) => {
      if (offline) return;
      if (dropped) {
        clearTimeout(retry);
        failures = 0;
        connect();
      }
      refresh();
    });

    return () => {
      stopped = true;
      subscription?.unsubscribe();
      clearTimeout(debounce);
      clearTimeout(retry);
      unsubscribeNetwork();
    };
  }, [apollo, customerId]);
};
