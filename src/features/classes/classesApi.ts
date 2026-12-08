import { supabase } from '../../lib/supabase'
import type { ClassBillingRow, ClassOnBlock, ClassBooking, ClassBookingStatus, ClassKind, ClassSlot, ClassSubscription, ClassSubscriptionStatus } from '../../types/domain'

function client() {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

const TZ = 'America/Argentina/Buenos_Aires'

/** Today in Argentina as "YYYY-MM-DD". */
export const todayAr = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })

/** When a class starts, as a Date (Argentina has no daylight saving: UTC−3). */
export const classStart = (date: string, startTime: string) => new Date(`${date}T${startTime}:00-03:00`)

/** Next `count` dates (from today, Argentina) that fall on an ISO weekday and haven't started yet. */
export function nextClassDates(weekday: number, startTime: string, count = 4): string[] {
  const [y, m, d] = todayAr().split('-').map(Number)
  const dates: string[] = []
  for (let i = 0; dates.length < count && i < 7 * count + 7; i++) {
    const day = new Date(Date.UTC(y, m - 1, d + i))
    const iso = ((day.getUTCDay() + 6) % 7) + 1
    const key = day.toISOString().slice(0, 10)
    if (iso === weekday && classStart(key, startTime).getTime() > Date.now()) dates.push(key)
  }
  return dates
}

/** "mar 15/12" */
export function formatClassDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d))
  const weekday = day.toLocaleDateString('es-AR', { weekday: 'short', timeZone: 'UTC' }).replace('.', '')
  return `${weekday} ${d}/${m}`
}

interface SlotRow {
  id: string
  club_id: string
  coach_id: string
  court_id: string
  kind: ClassKind
  capacity: number
  weekday: number
  start_time: string
  duration_min: number
  note: string | null
  active: boolean
  coach: { full_name: string; avatar_url: string | null } | null
  court: { name: string } | null
}

const SLOT_SELECT =
  'id, club_id, coach_id, court_id, kind, capacity, weekday, start_time, duration_min, note, active, coach:profiles!class_slots_coach_id_fkey ( full_name, avatar_url ), court:courts ( name )'

const toSlot = (r: SlotRow): ClassSlot => ({
  id: r.id,
  clubId: r.club_id,
  coachId: r.coach_id,
  coachName: r.coach?.full_name ?? 'Profe',
  coachAvatarUrl: r.coach?.avatar_url ?? null,
  courtId: r.court_id,
  courtName: r.court?.name ?? 'Cancha',
  kind: r.kind,
  capacity: r.capacity,
  weekday: r.weekday,
  startTime: r.start_time.slice(0, 5),
  durationMin: r.duration_min,
  note: r.note,
  active: r.active,
})

/** Active class times of the club, by day and hour. */
export async function fetchClassSlots(clubId: string): Promise<ClassSlot[]> {
  const { data, error } = await client()
    .from('class_slots')
    .select(SLOT_SELECT)
    .eq('club_id', clubId)
    .eq('active', true)
    .order('weekday')
    .order('start_time')
    .returns<SlotRow[]>()
  if (error) throw error
  return data.map(toSlot)
}

/** Taken places per class and date ("slotId|date" → count). */
export async function fetchClassAvailability(from: string, to: string): Promise<Record<string, number>> {
  const { data, error } = await client().rpc('class_availability', { p_from: from, p_to: to })
  if (error) throw error
  return Object.fromEntries((data as { slot_id: string; class_date: string; taken: number }[]).map((r) => [`${r.slot_id}|${r.class_date}`, r.taken]))
}

interface BookingRow {
  id: string
  slot_id: string
  student_id: string
  class_date: string
  status: ClassBookingStatus
  created_at: string
  subscription_id: string | null
  student: { full_name: string; avatar_url: string | null; unit_label: string | null } | null
}

const BOOKING_SELECT =
  'id, slot_id, student_id, class_date, status, created_at, subscription_id, student:profiles!class_bookings_student_id_fkey ( full_name, avatar_url, unit_label )'

const toBooking = (r: BookingRow): ClassBooking => ({
  id: r.id,
  slotId: r.slot_id,
  studentId: r.student_id,
  studentName: r.student?.full_name ?? 'Alumno',
  studentAvatarUrl: r.student?.avatar_url ?? null,
  studentUnit: r.student?.unit_label ?? null,
  classDate: r.class_date,
  status: r.status,
  createdAt: r.created_at,
  subscriptionId: r.subscription_id,
})

/** Bookings I can see from today on: my own as a student, or my students' as a coach (RLS decides). */
export async function fetchUpcomingBookings(filter: { studentId?: string; slotIds?: string[] }): Promise<ClassBooking[]> {
  let query = client()
    .from('class_bookings')
    .select(BOOKING_SELECT)
    .gte('class_date', todayAr())
    .in('status', ['pending', 'accepted'])
    .order('class_date')
  if (filter.studentId) query = query.eq('student_id', filter.studentId)
  if (filter.slotIds) {
    if (filter.slotIds.length === 0) return []
    query = query.in('slot_id', filter.slotIds)
  }
  const { data, error } = await query.returns<BookingRow[]>()
  if (error) throw error
  return data.map(toBooking)
}

/** Coach: my own class times, active or not. */
export async function fetchCoachSlots(coachId: string): Promise<ClassSlot[]> {
  const { data, error } = await client()
    .from('class_slots')
    .select(SLOT_SELECT)
    .eq('coach_id', coachId)
    .order('active', { ascending: false })
    .order('weekday')
    .order('start_time')
    .returns<SlotRow[]>()
  if (error) throw error
  return data.map(toSlot)
}

export interface NewSlotInput {
  courtId: string
  kind: ClassKind
  capacity: number
  weekday: number
  startTime: string
  durationMin: number
  note: string
}

export async function createClassSlot(input: NewSlotInput) {
  const { error } = await client().rpc('coach_create_slot', {
    p_court_id: input.courtId,
    p_kind: input.kind,
    p_capacity: input.capacity,
    p_weekday: input.weekday,
    p_start_time: input.startTime,
    p_duration_min: input.durationMin,
    p_note: input.note,
  })
  if (error) throw error
}

export async function deactivateClassSlot(slotId: string) {
  const { error } = await client().rpc('coach_deactivate_slot', { p_slot_id: slotId })
  if (error) throw error
}

export async function requestClass(slotId: string, date: string) {
  const { error } = await client().rpc('request_class', { p_slot_id: slotId, p_date: date })
  if (error) throw error
}

export async function respondClassBooking(bookingId: string, accept: boolean) {
  const { error } = await client().rpc('respond_class_booking', { p_booking_id: bookingId, p_accept: accept })
  if (error) throw error
}

export async function cancelClassBooking(bookingId: string) {
  const { error } = await client().rpc('cancel_class_booking', { p_booking_id: bookingId })
  if (error) throw error
}

export async function cancelClassDay(slotId: string, date: string) {
  const { error } = await client().rpc('coach_cancel_class_day', { p_slot_id: slotId, p_date: date })
  if (error) throw error
}

interface SubscriptionRow {
  id: string
  slot_id: string
  student_id: string
  starts_on: string
  status: ClassSubscriptionStatus
  student: { full_name: string; avatar_url: string | null; unit_label: string | null } | null
}

/** Open abonos (pending or active): mine as a student, or my students' as a coach (RLS decides). */
export async function fetchOpenSubscriptions(filter: { studentId?: string; slotIds?: string[] }): Promise<ClassSubscription[]> {
  let query = client()
    .from('class_subscriptions')
    .select('id, slot_id, student_id, starts_on, status, student:profiles!class_subscriptions_student_id_fkey ( full_name, avatar_url, unit_label )')
    .in('status', ['pending', 'active'])
    .order('created_at')
  if (filter.studentId) query = query.eq('student_id', filter.studentId)
  if (filter.slotIds) {
    if (filter.slotIds.length === 0) return []
    query = query.in('slot_id', filter.slotIds)
  }
  const { data, error } = await query.returns<SubscriptionRow[]>()
  if (error) throw error
  return data.map((r) => ({
    id: r.id,
    slotId: r.slot_id,
    studentId: r.student_id,
    studentName: r.student?.full_name ?? 'Alumno',
    studentAvatarUrl: r.student?.avatar_url ?? null,
    studentUnit: r.student?.unit_label ?? null,
    startsOn: r.starts_on,
    status: r.status,
  }))
}

export async function requestSubscription(slotId: string, startsOn: string) {
  const { error } = await client().rpc('request_class_subscription', { p_slot_id: slotId, p_starts_on: startsOn })
  if (error) throw error
}

export async function respondSubscription(subscriptionId: string, accept: boolean) {
  const { error } = await client().rpc('respond_class_subscription', { p_subscription_id: subscriptionId, p_accept: accept })
  if (error) throw error
}

export async function cancelSubscription(subscriptionId: string) {
  const { error } = await client().rpc('cancel_class_subscription', { p_subscription_id: subscriptionId })
  if (error) throw error
}

/** Calls `onChange` when class times or bookings change. Returns an unsubscribe function. */
export function subscribeToClasses(onChange: () => void): () => void {
  const sb = client()
  const channel = sb
    .channel(`classes-${Math.random().toString(36).slice(2)}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'class_bookings' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'class_slots' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'class_subscriptions' }, onChange)
    .subscribe()
  return () => {
    sb.removeChannel(channel)
  }
}

/** Club staff: the class behind a court block, or null if the block isn't a class from the app. */
export async function fetchClassForBlock(blockId: string): Promise<ClassOnBlock | null> {
  const { data, error } = await client().rpc('class_for_block', { p_block_id: blockId })
  if (error) throw error
  const rows = data as {
    slot_id: string
    class_date: string
    kind: ClassKind
    capacity: number
    coach_name: string
    student_name: string | null
    student_unit: string | null
    booking_kind: 'single' | 'subscription' | null
  }[]
  if (rows.length === 0) return null
  return {
    slotId: rows[0].slot_id,
    classDate: rows[0].class_date,
    kind: rows[0].kind,
    capacity: rows[0].capacity,
    coachName: rows[0].coach_name,
    students: rows
      .filter((r) => r.student_name)
      .map((r) => ({ name: r.student_name!, unit: r.student_unit, abono: r.booking_kind === 'subscription' })),
  }
}

/** Club staff: one row per student per class between two local dates (inclusive). */
export async function fetchClassBillingReport(from: string, to: string): Promise<ClassBillingRow[]> {
  const { data, error } = await client().rpc('class_billing_report', { p_from: from, p_to: to })
  if (error) throw error
  return (
    data as {
      starts_at: string
      court: string
      coach_name: string
      kind: ClassKind
      student_name: string
      unit_label: string | null
      booking_kind: 'single' | 'subscription'
      given: boolean
    }[]
  ).map((r) => ({
    startsAt: r.starts_at,
    court: r.court,
    coachName: r.coach_name,
    kind: r.kind,
    studentName: r.student_name,
    unitLabel: r.unit_label,
    abono: r.booking_kind === 'subscription',
    given: r.given,
  }))
}

export function classErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error)
  const map: Record<string, string> = {
    not_club_coach: 'Solo el profe (o el club) puede hacer esto.',
    court_not_found: 'Elegí una cancha del club.',
    invalid_class_time: 'Las clases van entre las 7:00 y las 24:00.',
    class_slot_overlaps: 'Ya hay una clase en esa cancha a esa hora ese día.',
    class_not_found: 'Esa clase ya no está disponible.',
    player_not_in_club: 'Esa clase es de otro club.',
    own_class: 'No podés pedirte una clase a vos mismo.',
    invalid_class_date: 'Elegí una fecha de las que aparecen.',
    class_started: 'Esa clase ya empezó.',
    already_requested: 'Ya pediste esa clase (o ya tenés abono en ese horario).',
    class_full: 'Esa clase ya está completa.',
    court_busy: 'Ese día la cancha ya está ocupada a esa hora.',
    already_answered: 'Esa solicitud ya fue respondida.',
    not_allowed: 'No podés cancelar esta clase.',
  }
  const key = Object.keys(map).find((k) => message.includes(k))
  return key ? map[key] : 'Algo salió mal. Probá de nuevo.'
}
