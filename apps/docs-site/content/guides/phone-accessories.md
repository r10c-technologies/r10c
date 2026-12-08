---
title: Guía para una tienda de accesorios de celular
description: Fundas, vidrios y cargadores por pieza, cada uno ajustado a los teléfonos con los que funciona.
order: 2
---

En una tienda de accesorios, la pregunta del comprador no es qué producto es,
sino si le queda a su teléfono. Esta guía recorre lo que la plataforma ya hace
por esa tienda y nombra el caso de uso detrás de cada paso.

## 1. Dejar la tienda lista

- La plataforma abre la tienda: la da de alta con sus módulos e invita a su
  primer administrador :use-case[party-management:organization:onboard],
  :use-case[party-management:organization:invite-admin]. Cambia los módulos
  contratados :use-case[party-management:organization:set-entitlements], y
  puede suspender la tienda y reactivarla
  :use-case[party-management:organization:suspend],
  :use-case[party-management:organization:reinstate]. Una tienda suspendida
  no se ve en la tienda en línea, no vende y sus miembros no entran.
- Para ayudar, la plataforma puede entrar a la tienda por un tiempo
  limitado y con un motivo: en solo lectura
  :use-case[authn:crossing:open], o con escritura
  :use-case[authn:crossing:act]. Cada entrada queda registrada, y el
  administrador de la tienda ve quién entró, cuándo y por qué en sus Accesos
  de la plataforma :use-case[authn:crossing:read]. Suspender la tienda
  termina las entradas abiertas.
- Ver qué módulos tiene contratados la tienda, y si cada uno está
  funcionando: :use-case[access-management:entitlement:read].
- Registrar los datos fiscales de la tienda
  :use-case[party-management:organization:set-fiscal-identity] y el número de
  WhatsApp que verá el comprador
  :use-case[party-management:organization:set-whatsapp-number].
- Decidir si se aceptan enlaces de pago
  :use-case[party-management:organization:set-payment-link-acceptance].

## 2. Dar de alta el catálogo

- Crear cada producto con su asistente, y marcar en él los modelos de teléfono
  a los que les queda, o que es universal
  :use-case[product-configuration-management:product-offering:write].
- La lista de modelos es de la plataforma, la misma para todas las tiendas; un
  modelo que ya no se vende se retira, y se puede restaurar
  :use-case[catalog-reference:device-model:retire],
  :use-case[catalog-reference:device-model:restore].
- Cuando una ficha cambia, revisarla y liberar la versión nueva
  :use-case[product-configuration-management:product-specification:revise],
  :use-case[product-configuration-management:product-specification:release].
- Bajar el precio por volumen si se vende al mayoreo
  :use-case[product-configuration-management:product-offering-price:set-price-tiers].
- Cargar el catálogo desde una hoja de cálculo cuando la tienda ya lo lleva en
  un archivo: cada fila se carga por su cuenta y la hoja dice cuál no entró
  :use-case[product-configuration-management:catalog-import:import].
- Declarar en la ficha las características que el comprador compara, y llenar
  sus valores en cada oferta para que pueda filtrar por ellas
  :use-case[product-configuration-management:product-specification:set-characteristics], :use-case[product-configuration-management:product-offering:set-characteristic-values].
- Sugerir lo que se compra junto, que el comprador ve al lado del producto
  :use-case[product-configuration-management:product-offering:set-suggestions].
- Retirar una ficha que ya no se vende, o marcarla obsoleta cuando otra la
  reemplaza; lo vendido conserva la suya
  :use-case[product-configuration-management:product-specification:retire], :use-case[product-configuration-management:product-specification:obsolete].
- Vender la misma funda en varios colores, cada color con su propia existencia
  :use-case[product-configuration-management:product-offering:set-variant].
- Vender un combo a un solo precio, la funda con su vidrio, que descuenta cada
  pieza de su propia existencia :use-case[product-configuration-management:product-offering:set-kit].
- Retirar una oferta de la tienda cuando haga falta
  :use-case[product-configuration-management:product-offering:unpublish].
- La plataforma puede retener una oferta publicada que incumple sus reglas, con
  un motivo, y liberarla después
  :use-case[marketplace-catalog:offering-hold:write],
  :use-case[marketplace-catalog:offering-hold:release]. Retenida, no se ve en
  la tienda en línea ni se puede comprar, aunque se vuelva a publicar; el
  administrador ve el motivo en la oferta, «En revisión por la plataforma».

## 3. Contar la existencia

- Registrar la mercadería que entra y los conteos como movimientos
  :use-case[stock-management:stock-movement:write], y consultar la posición
  :use-case[stock-management:stock-item:read].
- Revisar el historial de cada producto: qué entró, qué salió y por qué
  :use-case[stock-management:stock-movement:read].
- Ver lo que hay apartado por compras en curso
  :use-case[stock-management:reservation:read].

## 4. Publicar, y que el comprador encuentre lo suyo

- Publicar la oferta :use-case[product-configuration-management:product-offering:publish].
- En la tienda en línea, el comprador filtra por el modelo de su teléfono y ve
  solo lo que le queda, más lo universal
  :use-case[marketplace-catalog:published-offering:filter-by-device].

## 5. Vender, despachar y entregar

- Venta en línea :use-case[order-management:checkout-group:checkout] y en el
  mostrador :use-case[sales-management:sales-channel:sell].
- Despachar con guía y registrar la entrega, el rechazo o la devolución
  :use-case[shipping-order-management:shipping-order:record-guide],
  :use-case[shipping-order-management:shipping-order:dispatch],
  :use-case[shipping-order-management:shipping-order:record-delivery],
  :use-case[shipping-order-management:shipping-order:record-refusal],
  :use-case[shipping-order-management:shipping-order:record-return].
- Cancelar cuando corresponde :use-case[order-management:product-order:cancel].
- Con enlace de pago, la orden espera: el vendedor envía el enlace, recibe el
  comprobante y confirma el pago
  :use-case[order-management:product-order:set-payment-link], :use-case[order-management:product-order:attach-payment-evidence], :use-case[order-management:product-order:confirm-payment].

## 6. Ver lo que se liquida

- Los términos de comisión :use-case[settlement-management:agreement:read], los
  apuntes de cada venta :use-case[settlement-management:commission-entry:read]
  y el pago de cada corte :use-case[settlement-management:vendor-payout:read].
  La plataforma registra la transferencia que lo paga
  :use-case[settlement-management:vendor-payout:disburse].
- Ver los cortes en los que se liquidó cada apunte
  :use-case[settlement-management:settlement-run:read].

## 7. Después de la venta

- Recibir en el mostrador lo que el comprador trae de vuelta. La devolución es
  un registro propio: la venta no se toca, y el dinero o el crédito regresa
  con la mercadería :use-case[order-management:product-order:return].
- Atender las solicitudes de devolución que el comprador hace desde su recibo:
  aceptarla, para que la traiga o para que la recoja un mensajero, o
  rechazarla diciendo por qué
  :use-case[order-management:return-request:accept], :use-case[order-management:return-request:decline].
- Cuando la recoge un mensajero, anotar que la recogió y que llegó a la
  tienda; el reembolso espera a la mercadería
  :use-case[shipping-order-management:shipping-order:record-pickup], :use-case[shipping-order-management:shipping-order:record-receipt].
- Ajustar una línea cuando lo despachado no es exactamente lo pedido, antes de que el comprador pague: él acepta o rechaza el ajuste
  desde su recibo
  :use-case[order-management:product-order:adjust-lines], :use-case[order-management:product-order:adjustment].

## 8. Clientes y crédito

- Dar de alta a los clientes de la tienda, o cargarlos desde una hoja con lo
  que ya debían
  :use-case[sales-management:customer:write], :use-case[sales-management:customer-import:import].
- Darle a un cliente sus propios precios, uno por uno o desde una hoja de
  precios
  :use-case[sales-management:customer:set-prices], :use-case[sales-management:customer-import:import-prices].
- Fijar hasta cuánto puede comprar al crédito
  :use-case[sales-management:customer:set-credit-limit].
- Leer su estado de cuenta: cada cargo, abono e interés es un movimiento, y
  ningún saldo se escribe encima de otro
  :use-case[sales-management:account-movement:read].
- Registrar lo que paga, devolverle un saldo a favor y perdonarle un interés
  :use-case[sales-management:customer:record-payment], :use-case[sales-management:customer:refund-credit], :use-case[sales-management:customer:waive-interest].
- Enviarle su estado de cuenta al correo que tiene registrado
  :use-case[sales-management:customer:send-statement].
- Invitarlo a comprar en línea con su cuenta, y deshacer el enlace cuando
  haga falta
  :use-case[sales-management:customer:invite-buyer], :use-case[sales-management:customer:unlink-buyer].

## 9. Lo que hace el comprador

Desde el recibo de su pedido, el comprador pide una devolución y califica lo
que recibió, sin necesidad de una cuenta.

- Acepta la invitación con su propia sesión, y puede soltar el enlace él mismo
  :use-case[sales-management:buyer-link:redeem], :use-case[sales-management:buyer-link:unlink].
- Encuentra su pedido otra vez con su correo, por un enlace de un solo uso
  :use-case[order-management:checkout-group:send-access-link].
- Abre el comprobante de cualquiera de sus pedidos desde Mi cuenta, con su
  propia sesión :use-case[order-management:checkout-group:open-receipt].

## 10. La gente de la tienda

- Darle a cada persona el papel que le toca, y cerrar sus sesiones cuando deja
  de trabajar en la tienda
  :use-case[authn:user-identity:update-aspects], :use-case[authn:user-identity:revoke-sessions].
- Definir los papeles de la tienda, como Cajero, Bodega o Catálogo, y lo que
  cada uno permite :use-case[access-management:role:write],
  :use-case[access-management:role:set-permissions]. Un papel solo da lo que
  la tienda tiene contratado y lo que tiene quien lo define.
- Invitar al personal con sus papeles, y cambiárselos después
  :use-case[party-management:organization:invite-staff],
  :use-case[access-management:membership:assign-roles]. Una persona del
  personal puede hacer en la tienda lo que sus papeles le dan, y nada más; un
  cambio vale en menos de un minuto.

## 11. Ensayarlo

El [guion de la demostración](/es/demo/phone-accessories/) recorre esto mismo, paso a
paso. Para probar las cargas están la
[hoja de clientes](/samples/phone-accessories-clientes.csv) y la
[hoja de precios](/samples/phone-accessories-precios.csv) de la tienda de ejemplo.
