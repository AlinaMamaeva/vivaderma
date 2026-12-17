import type { SmsCategory, SmsEvent } from '../generated/prisma/client.js'
import { environment } from '../config/environment.js'
import { httpsBase } from './sms-provider.js'

export const smsEvents = {
  APPOINTMENT_REQUESTED: ['APPOINTMENTS', 'Your appointment request was received.', 'Ваш запрос на запись получен.'],
  APPOINTMENT_CONFIRMED: ['APPOINTMENTS', 'Your appointment was confirmed.', 'Ваша запись подтверждена.'],
  APPOINTMENT_CANCELLED: ['APPOINTMENTS', 'Your appointment was cancelled.', 'Ваша запись отменена.'],
  APPOINTMENT_RESCHEDULED: ['APPOINTMENTS', 'Your appointment time changed.', 'Время вашей записи изменилось.'],
  APPOINTMENT_REMINDER: ['APPOINTMENTS', 'You have an upcoming appointment.', 'Напоминаем о предстоящей записи.'],
  PATIENT_MESSAGE: ['ACCOUNT', 'You have a new private message.', 'У вас новое личное сообщение.'],
  VISIT_PUBLISHED: ['ACCOUNT', 'You have a new update in your account.', 'В личном кабинете есть обновление.'],
  SKINCARE_PLAN_PUBLISHED: ['ACCOUNT', 'You have a new update in your account.', 'В личном кабинете есть обновление.'],
  ORDER_PAID: ['ORDERS', 'Your order payment was received.', 'Оплата заказа получена.'],
  ORDER_SHIPPED: ['ORDERS', 'Your order has shipped.', 'Ваш заказ отправлен.'],
  ORDER_PICKUP: ['ORDERS', 'Your order is ready for pickup.', 'Ваш заказ готов к выдаче.'],
  ACCOUNT_NOTICE: ['ACCOUNT', 'There is an update for you in your account.', 'В личном кабинете есть обновление.'],
} satisfies Record<SmsEvent, [SmsCategory, string, string]>

export function smsText(event: SmsEvent, language: string, short: boolean) {
  const russian = language === 'ru'
  const line = short ? russian ? 'Проверьте личный кабинет.' : 'Please check your account.' : smsEvents[event][russian ? 2 : 1]
  const site = httpsBase(environment.SMS_WEBSITE_URL) ?? 'https://vivaderma.example.test'
  return 'Viva Derma: ' + line + ' ' + site + '/account ' + (russian ? 'Отписка: STOP.' : 'Reply STOP to opt out.')
}
