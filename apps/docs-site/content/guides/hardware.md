---
title: Guía para una ferretería
description: De abrir la tienda a cobrar la comisión, para quien vende cable por metro, tornillos por ciento y clavos por libra.
order: 1
---

Una ferretería vende casi nada por pieza. El cable se corta por metro, el tornillo
se cuenta por ciento, el clavo se pesa por libra, y el mismo producto se vende
suelto y en caja. Esta guía recorre lo que la plataforma ya hace por esa tienda,
paso a paso, y nombra el caso de uso detrás de cada paso.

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
- Registrar los datos fiscales de la tienda, que van en cada factura electrónica:
  :use-case[party-management:organization:set-fiscal-identity].
- Indicar el número de WhatsApp que verá el comprador:
  :use-case[party-management:organization:set-whatsapp-number].
- Decidir si se aceptan enlaces de pago, el pago que el comprador hace fuera de
  la plataforma y el vendedor confirma:
  :use-case[party-management:organization:set-payment-link-acceptance].

## 2. Dar de alta el catálogo

- Crear cada producto con su asistente: la ficha técnica y la oferta que se
  publica en la tienda :use-case[product-configuration-management:product-offering:write].
- Decir en qué se vende cada oferta y de a cuánto: el cable por metro con paso
  de medio metro, el tornillo por ciento, el clavo por libra
  :use-case[product-configuration-management:product-offering:set-sale-unit].
- Vender una caja o un rollo **sin llevar otra existencia**: la presentación
  descuenta de la oferta base, multiplicando por su contenido
  :use-case[product-configuration-management:product-offering:draw-on-stock].
- Bajar el precio por volumen, para toda la línea, desde la cantidad que se
  decida :use-case[product-configuration-management:product-offering-price:set-price-tiers].
- Cuando una ficha cambia, revisarla y liberar la versión nueva; lo ya vendido
  conserva la versión con la que se vendió
  :use-case[product-configuration-management:product-specification:revise],
  :use-case[product-configuration-management:product-specification:release].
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
- Vender un juego a un solo precio, la caja de herramientas con su martillo y
  sus desarmadores, que descuenta cada pieza de su propia existencia
  :use-case[product-configuration-management:product-offering:set-kit].

## 3. Contar la existencia

- Registrar la mercadería que entra, los conteos y las bajas como movimientos:
  nunca se escribe una cantidad encima de otra
  :use-case[stock-management:stock-movement:write].
- Consultar la posición de cada producto y lo que hay apartado por compras en
  curso :use-case[stock-management:stock-item:read],
  :use-case[stock-management:reservation:read].
- Revisar el historial de cada producto: qué entró, qué salió y por qué
  :use-case[stock-management:stock-movement:read].

## 4. Publicar

- Publicar la oferta en la tienda en línea, y retirarla cuando haga falta
  :use-case[product-configuration-management:product-offering:publish],
  :use-case[product-configuration-management:product-offering:unpublish].
- La plataforma puede retener una oferta publicada que incumple sus reglas, con
  un motivo, y liberarla después
  :use-case[marketplace-catalog:offering-hold:write],
  :use-case[marketplace-catalog:offering-hold:release]. Retenida, no se ve en
  la tienda en línea ni se puede comprar, aunque se vuelva a publicar; el
  administrador ve el motivo en la oferta, «En revisión por la plataforma».

## 5. Vender

- En la tienda en línea, el comprador arma su carrito y paga con tarjeta,
  contra entrega o con enlace de pago
  :use-case[order-management:checkout-group:checkout].
- En el mostrador, la misma venta se hace desde el punto de venta de la tienda,
  con el mismo inventario y el mismo libro de ventas
  :use-case[sales-management:sales-channel:sell].
- Con enlace de pago, la orden espera: el vendedor envía el enlace, recibe el
  comprobante y confirma el pago
  :use-case[order-management:product-order:set-payment-link],
  :use-case[order-management:product-order:attach-payment-evidence],
  :use-case[order-management:product-order:confirm-payment].

## 6. Despachar y entregar

- Anotar la guía del envío y despachar el paquete
  :use-case[shipping-order-management:shipping-order:record-guide],
  :use-case[shipping-order-management:shipping-order:dispatch].
- Registrar lo que pasó: entregado, rechazado o devuelto
  :use-case[shipping-order-management:shipping-order:record-delivery],
  :use-case[shipping-order-management:shipping-order:record-refusal],
  :use-case[shipping-order-management:shipping-order:record-return].
- Cancelar una orden cuando corresponde: la mercadería regresa a la existencia y
  el dinero al comprador :use-case[order-management:product-order:cancel].

## 7. Ver lo que se liquida

- Consultar los términos de comisión acordados con la plataforma
  :use-case[settlement-management:agreement:read].
- Ver los apuntes de comisión de cada venta y los cortes en los que se
  liquidaron :use-case[settlement-management:commission-entry:read],
  :use-case[settlement-management:settlement-run:read].
- Ver el pago que le corresponde en cada corte
  :use-case[settlement-management:vendor-payout:read]. La plataforma registra
  la transferencia que paga a la tienda
  :use-case[settlement-management:vendor-payout:disburse], y un pago negativo
  se descuenta del siguiente corte.

## 8. Después de la venta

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
- Ajustar una línea medida cuando el corte no salió exacto, el cable que salió con medio metro de más, antes de que el comprador pague: él acepta o rechaza el ajuste
  desde su recibo
  :use-case[order-management:product-order:adjust-lines], :use-case[order-management:product-order:adjustment].

## 9. Clientes y crédito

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

## 10. Lo que hace el comprador

Desde el recibo de su pedido, el comprador pide una devolución y califica lo
que recibió, sin necesidad de una cuenta.

- Acepta la invitación con su propia sesión, y puede soltar el enlace él mismo
  :use-case[sales-management:buyer-link:redeem], :use-case[sales-management:buyer-link:unlink].
- Encuentra su pedido otra vez con su correo, por un enlace de un solo uso
  :use-case[order-management:checkout-group:send-access-link].
- Abre el comprobante de cualquiera de sus pedidos desde Mi cuenta, con su
  propia sesión :use-case[order-management:checkout-group:open-receipt].

## 11. La gente de la tienda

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

## 12. Ensayarlo

El [guion de la demostración](/es/demo/hardware/) recorre esto mismo, paso a
paso. Para probar las cargas están la
[hoja de clientes](/samples/hardware-clientes.csv) y la
[hoja de precios](/samples/hardware-precios.csv) de la tienda de ejemplo.
