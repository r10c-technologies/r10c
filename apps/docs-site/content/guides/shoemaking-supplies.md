---
title: Guía para una peletería
description: Material para zapatería vendido por yarda, por par y por litro, con cortes que salen del mismo rollo.
order: 3
---

Una peletería vende material para quien fabrica o repara calzado: el sintético se
corta por yarda, las suelas van por par y el pegamento por litro. Esta guía
recorre lo que la plataforma ya hace por esa tienda y nombra el caso de uso
detrás de cada paso.

> Las unidades de venta siguen la decisión todavía propuesta sobre cómo se vende
> una oferta (unidad y paso). Las llamadas con peleterías pueden cambiar qué
> unidades se ofrecen; esta guía se revisa entonces.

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
- Decidir si se aceptan enlaces de pago, el pago que el comprador hace fuera de
  la plataforma y el vendedor confirma
  :use-case[party-management:organization:set-payment-link-acceptance].

## 2. Dar de alta el catálogo

- Crear cada producto con su asistente
  :use-case[product-configuration-management:product-offering:write].
- Decir en qué se vende: el sintético por yarda con paso de un cuarto, la suela
  por par, el pegamento por litro
  :use-case[product-configuration-management:product-offering:set-sale-unit].
- Vender un rollo entero o un paquete de suelas descontando de la misma
  existencia que el corte suelto
  :use-case[product-configuration-management:product-offering:draw-on-stock].
- Bajar el precio por volumen para el taller que compra en cantidad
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
- Vender la misma cuerina en varios colores, cada color con su propia
  existencia :use-case[product-configuration-management:product-offering:set-variant].
- Cuando una ficha cambia, revisarla y liberar la versión nueva; lo ya vendido
  conserva la versión con la que se vendió
  :use-case[product-configuration-management:product-specification:revise], :use-case[product-configuration-management:product-specification:release].
- Retirar una oferta de la tienda cuando haga falta
  :use-case[product-configuration-management:product-offering:unpublish].
- La plataforma puede retener una oferta publicada que incumple sus reglas, con
  un motivo, y liberarla después
  :use-case[marketplace-catalog:offering-hold:write],
  :use-case[marketplace-catalog:offering-hold:release]. Retenida, no se ve en
  la tienda en línea ni se puede comprar, aunque se vuelva a publicar; el
  administrador ve el motivo en la oferta, «En revisión por la plataforma».

## 3. Contar la existencia

- Registrar la mercadería que entra, los cortes de inventario y las mermas como
  movimientos :use-case[stock-management:stock-movement:write], y consultar la
  posición :use-case[stock-management:stock-item:read].
- Revisar el historial de cada producto: qué entró, qué salió y por qué
  :use-case[stock-management:stock-movement:read].
- Ver lo que hay apartado por compras en curso
  :use-case[stock-management:reservation:read].

## 4. Publicar y vender

- Publicar la oferta :use-case[product-configuration-management:product-offering:publish].
- Venta en línea :use-case[order-management:checkout-group:checkout] y en el
  mostrador, que en una peletería es la mayor parte
  :use-case[sales-management:sales-channel:sell].
- Con enlace de pago, la orden espera: el vendedor envía el enlace, recibe el
  comprobante y confirma el pago
  :use-case[order-management:product-order:set-payment-link], :use-case[order-management:product-order:attach-payment-evidence], :use-case[order-management:product-order:confirm-payment].

## 5. Despachar y entregar

- Despachar con guía y registrar el resultado
  :use-case[shipping-order-management:shipping-order:record-guide],
  :use-case[shipping-order-management:shipping-order:dispatch],
  :use-case[shipping-order-management:shipping-order:record-delivery].
- Cancelar cuando corresponde; lo cortado regresa a la existencia como
  movimiento :use-case[order-management:product-order:cancel].
- Registrar también el paquete que el destinatario rechazó y el que volvió a la
  tienda :use-case[shipping-order-management:shipping-order:record-refusal],
  :use-case[shipping-order-management:shipping-order:record-return].

## 6. Ver lo que se liquida

- Los términos :use-case[settlement-management:agreement:read], los apuntes
  :use-case[settlement-management:commission-entry:read] y el pago de cada corte
  :use-case[settlement-management:vendor-payout:read]. La plataforma registra
  la transferencia que lo paga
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
- Ajustar una línea medida cuando el corte no salió exacto, la yarda de cuerina que salió más larga, antes de que el comprador pague: él acepta o rechaza el ajuste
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

El [guion de la demostración](/es/demo/shoemaking-supplies/) recorre esto mismo, paso a
paso. Para probar las cargas están la
[hoja de clientes](/samples/shoemaking-supplies-clientes.csv) y la
[hoja de precios](/samples/shoemaking-supplies-precios.csv) de la tienda de ejemplo.
