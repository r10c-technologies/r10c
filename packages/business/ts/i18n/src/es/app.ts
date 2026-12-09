/**
 * Copy owned by the three Next apps, one sub-tree per app.
 *
 * Only what an app authors. Chrome the shells render — breadcrumb root, the
 * account destinations, sign out — belongs to `shell`, and theme captions to
 * `controls`; nothing outside `apps/` may reference a key from here.
 */
export const app = {
  admin: {
    brand: 'r10c Admin',
    title: 'r10c · Administración del marketplace',
    description: 'Back-office del marketplace r10c.',
    /** The two palettes the account menu offers (#530). */
    themes: {
      ocean: 'Océano',
      midnight: 'Medianoche',
    },
    // El inicio del vendedor (#563): lo que requiere su atención hoy.
    home: {
      tiles: 'Pendientes de hoy',
      none: 'Cuando actúe por una organización, aquí verá lo que requiere su atención.',
    },
    nav: {
      // `//home`, where the proxy lands an authenticated visitor. Not the
      // breadcrumb root — that is the shell's `shell:breadcrumbs.home`.
      dashboard: 'Panel',
      account: 'Cuenta',
    },
    // Una sesión de la tienda (ADR 0093) que llegó a la administración.
    buyerSession: {
      heading: 'Esta es una cuenta de la tienda',
      body: 'Inició sesión como comprador. La administración es para vendedores y personal de la plataforma; su cuenta de comprador está en la tienda.',
      toStore: 'Ir a la tienda',
      signOut: 'Cerrar sesión',
    },
    menu: {
      trigger: 'Admin',
      preferences: 'Preferencias',
      signOut: 'Cerrar sesión',
    },
    account: {
      title: 'Cuenta',
      signedIn: 'Sesión iniciada',
      verified: 'Identidad verificada por marketplace-admin-service.',
      failed:
        'No pudimos verificar tu sesión con el backend. Inicia sesión de nuevo.',
      userId: 'ID de usuario:',
      subject: 'Sujeto:',
      session: 'Sesión:',
      roles: 'Roles:',
      none: '(ninguno)',
      signingOut: 'Cerrando sesión…',
    },
    playground: 'Laboratorio del sistema de diseño',
  },
  auth: {
    brand: 'r10c Identity',
    title: 'r10c · Identidad',
    description: 'Inicia sesión en la flota r10c.',
    signIn: {
      overline: 'Identidad',
      title: 'Iniciar sesión',
      subtitle: 'Accede a la flota del marketplace r10c.',
      continue: 'Continuar',
      hosted:
        'Te llevaremos a r10c Identity para verificar tu identidad. Ahí puedes crear una cuenta, recuperarla o usar un segundo factor.',
      errors: {
        providerUnavailable: 'No pudimos contactar al proveedor de identidad.',
        invalidState: 'Ese enlace de acceso ya expiró. Vuelve a intentarlo.',
        accountInactive: 'Tu cuenta está suspendida.',
        accessDenied: 'Cancelaste el inicio de sesión.',
        invalidRequest: 'La respuesta del proveedor llegó incompleta.',
        unexpected: 'Algo falló al iniciar sesión.',
      },
    },
  },
  marketplace: {
    title: 'r10c · Marketplace',
    description: 'La tienda del marketplace r10c.',
    overline: 'Tienda',
    heading: 'Marketplace',
    lead: 'El mismo sistema de diseño entifix que la app de administración, con la paleta esmeralda propia de esta app. Cambia claro/oscuro abajo.',
    addToCart: 'Añadir al carrito',
    buttons: {
      title: 'Botones',
      subtitle: 'Los mismos átomos, con la marca de la tienda.',
      primary: 'Primario',
      secondary: 'Secundario',
      ghost: 'Fantasma',
      checkout: 'Pagar',
    },
    typography: {
      title: 'Tipografía',
      body: 'El texto base escala con el viewport y sigue la paleta activa.',
      caption:
        'Pie de foto — los colores de marca vienen del themes.css de esta app.',
    },
  },
  /**
   * The documentation site's own copy (apps/docs-site, #652 #653). Every page
   * of the site is generated from the capability and slice registers; this is
   * only the words around what they say.
   */
  docs: {
    brand: 'r10c',
    title: 'Documentación de r10c',
    description:
      'Qué hace r10c, quién puede hacerlo y dónde vive cada dato, generado desde el código.',
    languages: {
      title: 'Elige un idioma',
      es: 'Español',
      en: 'English',
    },
    home: {
      title: 'Inicio',
      description: 'Cuatro puertas al mismo registro, una por lector.',
      intro:
        'Cada caso de uso tiene una sola página, generada desde el registro de capacidades. Empieza por la entrada que te corresponde.',
      storybook: 'Componentes de la tienda (Storybook)',
      storybookNote:
        'Los componentes de la tienda, cada uno en sus estados, con su verificación de accesibilidad.',
    },
    audiences: {
      title: 'Para quién',
      developer: {
        title: 'Quien desarrolla',
        description:
          'Cada caso de uso por dominio, con los permisos que exige y los cruces entre servicios que usa.',
      },
      operator: {
        title: 'Quien opera la plataforma',
        description:
          'Qué rol concede cada permiso, y qué pasos hace un servicio en nombre de otro.',
      },
      merchant: {
        title: 'El comercio',
        description:
          'Lo que un vendedor puede hacer hoy, en qué pantalla, y lo que todavía no existe.',
      },
      evaluator: {
        title: 'Quien evalúa r10c',
        description:
          'Lo construido y lo planeado, contado desde el registro y no desde una promesa.',
      },
    },
    useCase: {
      id: 'Identificador',
      status: 'Estado',
      domain: 'Dominio',
      oda: 'Componente ODA',
      odaNone: 'Sin equivalente ODA',
      entities: 'Entidades',
      subject: 'sujeto',
      permissions: 'Permisos',
      crossing: 'cruce entre servicios',
      crossings: 'Cruces entre servicios',
      roles: 'Roles que lo conceden',
      noRole: 'Ningún rol: lo hace un servicio o el comprador',
      screens: 'Pantallas',
      // A title's verb where an entry has none of its own (#787).
      readVerb: 'Consultar',
      writeVerb: 'Registrar',
      noScreen: 'Ninguna pantalla: se invoca desde otra acción',
      verticals: 'Verticales',
      allVerticals: 'Todas',
      notBuilt:
        'Todavía no existe en el código. La fecha está en el hito, no aquí.',
      count: 'Casos de uso',
    },
    entityMap: {
      title: 'Mapa de entidades',
      description:
        'Las entidades que toca este caso de uso, con las partes que posee cada una y los registros a los que apunta.',
      from: 'Desde',
      member: 'Miembro',
      relation: 'Relación',
      to: 'Hacia',
      store: 'Store',
      part: 'Una parte propia',
      noStore: 'Sin store',
      noRelation:
        'Sus metadatos no declaran composición, enlace ni referencia a otro registro.',
      kinds: {
        composition: 'Composición: se escribe y se lee con su dueño',
        link: 'Enlace',
        reference: 'Referencia en el mismo store',
        id: 'Id en otro store, nunca un enlace',
      },
      short: {
        composition: 'posee',
        link: 'enlace',
        reference: 'referencia',
        id: 'id',
      },
    },
    api: {
      title: 'APIs',
      description:
        'Cada operación que sirve cada servicio, desde el documento OpenAPI que responde en $openapi.',
      intro:
        'Cada página se genera al compilar con el mismo ensamblado que sirve el servicio, sin levantar ningún servidor, así que no puede desviarse de él. Solo lectura: no hay área de pruebas, porque casi toda ruta pide una sesión o un token de cruce.',
      operations: 'operaciones',
      operation: 'Operación',
      slice: 'Slice',
      download: 'El documento OpenAPI',
      downloadNote: 'el JSON del que sale esta página.',
      name: 'Parámetro',
      in: 'En',
      required: 'Obligatorio',
      type: 'Tipo',
      yes: 'Sí',
      no: 'No',
      noParameters: 'Sin parámetros.',
      requestBody: 'Cuerpo de la solicitud',
      noBody: 'Sin cuerpo de solicitud.',
      noContent: 'sin cuerpo',
      failures: 'Fallos',
      none: 'Ninguno',
      problem: 'Cuerpo del error',
      problemNote:
        'Todo fallo responde application/problem+json con esta forma. Su code es la clave del catálogo errors, y un cliente decide por el code, nunca por el estado.',
      link: 'Su API',
    },
    flows: {
      title: 'Flujos',
      description:
        'Cada flujo por el que pasa una venta, paso a paso, compuesto con el mismo código que ejecuta el coordinador.',
      intro:
        'Un flujo es una hoja de ruta: el coordinador la compone una vez, a partir de una receta y de los hechos que verificó, y ejecuta sus pasos en orden sobre un motor durable. Estos son los flujos del MVP, cada uno para un vendedor.',
      diagram: 'Los pasos en orden, con cada rama que puede tomar una espera',
      interactive: 'Explorar el diagrama',
      static: 'Volver al diagrama estático',
      legendTitle: 'Cómo leerlo',
      legend: {
        pivot:
          'Borde grueso: el pivote. Antes de él todo paso se puede deshacer; después, el flujo solo avanza.',
        wait: 'Borde punteado: una espera a una respuesta de fuera del flujo.',
        compensatable:
          'Borde discontinuo: un paso que se deshace si falla un paso posterior antes del pivote.',
        retriable:
          'Borde simple: un paso que se reintenta hasta que sale bien, después del pivote.',
      },
      kinds: {
        pivot: 'Pivote',
        wait: 'Espera',
        compensatable: 'Se deshace si algo falla',
        retriable: 'Se reintenta hasta que sale bien',
      },
      columns: {
        order: 'N.º',
        step: 'Paso',
        kind: 'Tipo',
        service: 'Servicio',
        call: 'Llamada',
        undo: 'Se deshace con',
        when: 'Solo cuando',
      },
      coordinator: 'El propio coordinador',
      notUndone: 'No se deshace',
      always: 'Siempre',
      answeredWith: 'respondió',
      outcomes: {
        confirmed: 'el vendedor confirmó el pago',
        cancelled: 'el pago no llegó',
        delivered: 'entregado',
        refused: 'rechazado',
        unanswered: 'sin reporte a tiempo',
        received: 'llegó a la tienda',
      },
      lifecycles: {
        title: 'Ciclos de vida',
        intro:
          'Existencias, liquidación y pagos a vendedores no son flujos: son un libro de movimientos, un pliegue sobre dos eventos y un corte. Cada paso nombra lo que ya está registrado — un caso de uso, una ruta, un evento o un barrido — y el sitio no se construye si un paso nombra algo que no existe.',
        planned: 'planificado, todavía no construido',
        kinds: {
          capability: 'Caso de uso',
          route: 'Ruta',
          event: 'Evento',
          sweep: 'Barrido',
        },
        columns: {
          order: 'N.º',
          step: 'Paso',
          kind: 'Tipo',
          names: 'Qué nombra',
        },
        items: {
          stock: {
            title: 'Existencias, de la entrada a la venta',
            description:
              'La existencia es un libro de movimientos: nunca se sobrescribe una cantidad, y una compra aparta antes de descontar.',
            steps: {
              receive:
                'El vendedor registra un movimiento: mercadería que entra, un conteo o una baja.',
              hold: 'Al comprar, el flujo aparta lo pedido. Si no alcanza, la compra se rechaza ahí.',
              convert:
                'Cuando el cobro sale bien, lo apartado se convierte en venta.',
              release:
                'Si el flujo falla antes del cobro, lo apartado se libera.',
              expire:
                'Un barrido libera lo que se apartó y nunca se cobró, al vencer su plazo.',
              restore:
                'Una cancelación o una devolución regresa la mercadería con un movimiento nuevo.',
              announce:
                'Cada cambio se anuncia, y las pestañas abiertas del vendedor lo ven sin recargar.',
              read: 'El vendedor consulta su posición de existencias.',
            },
          },
          settlement: {
            title: 'Liquidación de una venta',
            description:
              'La comisión se escribe cuando la venta y su cobro han llegado los dos, y se revierte cuando la cancelación y su reembolso han llegado los dos.',
            steps: {
              terms:
                'La plataforma fija los términos de comisión del vendedor. Ningún rol del vendedor puede escribirlos.',
              placed:
                'La orden colocada trae las líneas del vendedor y el canal de venta.',
              captured: 'El cobro dice que el dinero se movió, y por cuánto.',
              entries:
                'Con las dos, se escriben los apuntes de comisión, a los términos vigentes al vender.',
              cancelled: 'La cancelación dice que la venta ya no va.',
              refunded:
                'El reembolso dice que el dinero regresó. Con los dos, los apuntes se revierten copiando los originales, no recalculando.',
              balance: 'El vendedor ve lo que le pagará el próximo corte.',
            },
          },
          payout: {
            title: 'Pago a un vendedor',
            description:
              'Un corte liquida todos los apuntes pendientes en un pago por vendedor, y el operador registra la transferencia que lo paga.',
            steps: {
              run: 'La plataforma corre el corte de liquidación.',
              settled:
                'Cada apunte pendiente queda asignado a ese corte, incluidas las reversiones.',
              payout:
                'Cada vendedor tiene su pago: lo bruto menos la comisión. Puede ser negativo y descontarse del siguiente.',
              disburse:
                'El operador registra la transferencia con su referencia; el corte queda pagado cuando no le queda nada por pagar. Un pago negativo se descuenta del siguiente corte.',
            },
          },
        },
      },
      scenarios: {
        'checkout-card': {
          title: 'Compra en la tienda, con tarjeta',
          description:
            'El comprador paga al comprar: se aparta el inventario, se escribe la orden, se cobra y luego se abre el envío.',
        },
        'checkout-cash-on-delivery': {
          title: 'Compra en la tienda, contra entrega',
          description:
            'El comprador le paga al mensajero: el vendedor debe aceptar contra entrega, y no se mueve dinero al comprar.',
        },
        'checkout-payment-link': {
          title: 'Compra en la tienda, con enlace de pago',
          description:
            'El comprador paga fuera de la plataforma: la orden espera a que el vendedor confirme el pago, y libera el inventario si nunca llega.',
        },
        'checkout-counter': {
          title: 'Venta en mostrador',
          description:
            'El vendedor vende en persona: la misma compra, con la mercadería entregada en el momento en lugar de enviada.',
        },
        delivery: {
          title: 'Entrega, contra entrega',
          description:
            'El vendedor despacha el paquete y el flujo espera al mensajero: entregado cierra la orden, rechazado espera la devolución.',
        },
        cancellation: {
          title: 'Cancelar una orden pagada',
          description:
            'La orden se bloquea contra el despacho, se devuelve el dinero, la mercadería vuelve al inventario y la orden se cierra.',
        },
        return: {
          title: 'Devolver mercadería de una venta al crédito',
          description:
            'Se reservan las líneas devueltas, se registra el reembolso de su parte, la mercadería vuelve al inventario, se abona la cuenta del cliente y la devolución se liquida.',
        },
        'return-pickup': {
          title: 'Devolución que recoge un mensajero',
          description:
            'El vendedor aceptó la solicitud del comprador: se envía un mensajero, y el dinero se devuelve solo cuando la mercadería llega a la tienda. Si nunca llega, se retira la recolección y se libera la devolución.',
        },
        adjustment: {
          title: 'Ajustar una línea medida antes del pago',
          description:
            'El comprador acepta lo que midió el vendedor: se reserva el ajuste, el apartado toma la nueva cantidad y la orden se reescribe al mismo precio por unidad.',
        },
      },
      steps: {
        flow: { commit: 'Punto de compromiso: nada que cobrar ahora' },
        fulfilment: {
          'await-delivery': 'Esperar el reporte del mensajero',
          'await-return': 'Esperar que vuelva el paquete',
          dispatch: 'Despachar el paquete',
          hold: 'Retener el envío',
          open: 'Abrir el envío',
          'open-confirmed': 'Abrir el envío de la orden confirmada',
          'open-pickup': 'Enviar al mensajero a recoger',
          'await-pickup': 'Esperar que la mercadería llegue a la tienda',
          withdraw: 'Retirar el envío',
        },
        order: {
          'await-payment': 'Esperar el pago',
          'claim-return': 'Reservar las líneas devueltas',
          'claim-cancel': 'Reservar la orden para cancelarla',
          close: 'Cerrar la orden',
          'close-cancelled': 'Cerrar la orden como cancelada',
          'close-fulfilled': 'Cerrar la orden como cumplida',
          confirm: 'Confirmar la orden',
          'mark-dispatched': 'Marcar la orden como entregada en mano',
          'mark-shipped': 'Marcar la orden como enviada',
          'notify-buyer': 'Enviar el comprobante al comprador',
          'open-group': 'Abrir el comprobante del comprador',
          'payment-decision': 'Esperar la decisión del vendedor',
          'settle-return': 'Liquidar la devolución',
          'release-return': 'Liberar la devolución',
          'settle-return-collected': 'Liquidar la devolución recibida',
          'claim-adjustment': 'Reservar el ajuste',
          'apply-adjustment': 'Reescribir la orden ajustada',
          write: 'Escribir la orden del vendedor',
        },
        payment: {
          capture: 'Cobrar',
          'cod-eligible': 'Verificar que se permite contra entrega',
          'record-collection': 'Registrar el efectivo cobrado',
          'record-confirmation': 'Registrar el pago confirmado',
          refund: 'Devolver el dinero',
          'refund-after-delivery':
            'Devolver el dinero al recibir la mercadería',
        },
        sales: {
          'credit-account': 'Abonar la devolución a la cuenta del cliente',
          'credit-account-collected':
            'Abonar a la cuenta del cliente lo que llegó',
        },
        stock: {
          convert: 'Convertir el apartado en venta',
          release: 'Liberar el apartado',
          reserve: 'Apartar el inventario',
          restore: 'Devolver la mercadería al inventario',
          resize: 'Ajustar el apartado a lo medido',
          'restore-collected': 'Devolver al inventario lo que llegó',
        },
      },
    },
    statuses: {
      implemented: 'Construido',
      planned: 'Planeado',
      'in-design': 'En diseño',
    },
    guides: {
      title: 'Guías por vertical',
      description:
        'De abrir la tienda a cobrar la comisión, para cada tipo de comercio del MVP.',
      inSpanish: '(en español, el idioma de los comerciantes a quienes sirven)',
    },
    demo: {
      title: 'Guion de la demostración',
      description:
        'Cada paso de la demostración por vertical, quién lo hace, en qué pantalla y desde qué momento preparado.',
      stage:
        'Antes de mostrar: `pnpm run demo:stage` deja cada momento en el laboratorio recién reiniciado, por los mismos flujos que usa un comercio. Katherine (`katherine@example.com`) es la compradora; cada tienda la atiende su administrador, y Mary (`mary@example.com`) es cajera de la ferretería. Toda cuenta sembrada usa la contraseña `Password123!`.',
      sheets: 'Hojas de ejemplo',
      sheetsIntro:
        'La hoja de clientes ya está cargada por la preparación; la de precios se carga en vivo.',
      customersSheet: 'Clientes',
      pricesSheet: 'Precios por cliente',
      step: 'Paso',
      who: 'Quién',
      screen: 'Pantalla',
      startsFrom: 'Parte de',
      useCase: 'Caso de uso',
      receiptOnly: 'Con el recibo, sin permiso',
      personas: {
        buyer: 'Katherine, compradora',
        vendor: 'El administrador de la tienda',
        operator: 'Ada, operadora de la plataforma',
        staff: 'Mary, cajera de la ferretería',
      },
      moments: {
        live: 'Nada preparado: se hace en vivo',
        'customers-imported':
          'Los clientes de la tienda, ya cargados de su hoja',
        'buyer-linked': 'Katherine, vinculada a su cuenta en la tienda',
        delivered: 'Un pedido de Katherine, entregado',
        overdue: 'Constructora Sol, con un saldo vencido y su interés',
        'on-account': 'Una compra de Katherine a su cuenta',
        measured:
          'Un corte medido de cable, esperando el ajuste antes del pago',
        adjusted:
          'Otro corte medido, con un ajuste propuesto esperando a Katherine',
        returning: 'Una devolución pedida por Katherine, esperando a la tienda',
        rated: 'El martillo, calificado por quienes lo recibieron',
      },
      steps: {
        'open-a-shop': 'Ada abre una tienda e invita a su administrador',
        'go-into-a-shop':
          'Ada entra a la ferretería, solo lectura, para ayudar a Alan',
        'define-a-role': 'Alan define qué puede hacer el rol Cajero',
        'cashier-sells':
          'Mary, la cajera, vende en el mostrador y no encuentra precios que cambiar',
        'see-who-went-in':
          'Alan ve en el registro de la tienda quién de la plataforma entró, y por qué',
        'buy-by-the-metre':
          'Katherine compra cable por metro y paga contra entrega',
        'buy-by-the-yard': 'Katherine compra cuerina por yarda',
        'my-account': 'Katherine ve su crédito y sus movimientos en Mi cuenta',
        'buy-on-account':
          'Katherine compra a su cuenta, al precio que le dieron',
        'ask-to-return': 'Katherine pide devolver parte de un pedido entregado',
        'accept-return-by-courier':
          'La tienda acepta la devolución y manda a recogerla',
        'record-pickup':
          'La tienda registra que el mensajero recogió el paquete',
        'adjust-measured-cut': 'La tienda ajusta el corte a lo que midió',
        'accept-adjustment':
          'Katherine acepta el ajuste y el pago espera el nuevo total',
        'overdue-statement':
          'La tienda abre el estado de cuenta vencido con su interés',
        'mail-statement': 'La tienda envía el estado de cuenta por correo',
        'load-price-sheet':
          'La tienda carga los precios por cliente desde la hoja',
        'sell-at-the-counter':
          'La tienda vende en mostrador a la cuenta del cliente',
        'see-ratings': 'Katherine ve la calificación del martillo',
        'filter-by-my-phone': 'Katherine filtra por el modelo de su teléfono',
        'dispatch-with-a-guide': 'La tienda registra la guía y despacha',
        'decline-return': 'La tienda rechaza una devolución y explica por qué',
        'own-prices': 'La tienda ve los precios propios de un cliente',
        'take-back-at-the-counter':
          'La tienda recibe una devolución en mostrador',
      },
    },
    // A domain as a merchant reads it, never its ODA name (#787).
    domains: {
      'party-management': 'Personas y organizaciones',
      'access-management': 'Acceso y roles',
      config: 'Configuración',
      authn: 'Inicio de sesión',
      'product-configuration-management': 'Productos y ofertas',
      'catalog-reference': 'Marcas y categorías',
      'marketplace-catalog': 'Catálogo publicado',
      'marketplace-vendor': 'Vendedores publicados',
      'stock-management': 'Existencias',
      'order-management': 'Pedidos',
      'payment-management': 'Pagos',
      'settlement-management': 'Liquidaciones y comisiones',
      'sales-management': 'Canales de venta',
      'shipping-order-management': 'Envíos',
    },
    // A screen that is not an entity's list, by the name its menu shows.
    screens: {
      'page:/account/organization': 'Mi organización',
      'page:/account/modules': 'Módulos',
      'page:/account/sessions': 'Sesiones',
      'storefront:cart': 'Carrito',
      'storefront:checkoutReview': 'Revisar el pedido',
      'wizard:product-setup': 'Nuevo producto',
      'wizard:counter-sale': 'Vender en mostrador',
      'wizard:catalog-import': 'Importar catálogo',
      'wizard:customer-import': 'Importar clientes',
      'wizard:customer-price-import': 'Importar precios de clientes',
      'storefront:search': 'Búsqueda de la tienda',
      'storefront:category': 'Categoría de la tienda',
      'storefront:orderStatus': 'Página del pedido',
      'storefront:orderFind': 'Encontrar mi pedido',
      'storefront:orderAccess': 'Abrir mi pedido',
      'storefront:account': 'Mi cuenta',
      'storefront:accountLink': 'Vincular mi cuenta',
      'storefront:accountCredit': 'Mi crédito con un vendedor',
    },
    verticals: {
      hardware: 'Ferretería',
      'phone-accessories': 'Accesorios de celular',
      'shoemaking-supplies': 'Insumos de zapatería',
    },
    catalog: {
      title: 'Servicios',
      description:
        'Cada slice con lo que despliega, los stores que escribe y las APIs y eventos que expone, derivado de tools/slices.',
      storesTitle: 'Stores',
      storesDescription:
        'Cada store con su plano, su partición y su único escritor.',
      kind: 'Tipo',
      kinds: {
        domain: 'Dominio',
        system: 'Sistema',
        component: 'Componente',
        resource: 'Recurso',
        api: 'API',
      },
      slice: 'Slice',
      status: 'Estado',
      sliceStatuses: { active: 'Activo', planned: 'Planeado' },
      domains: 'Dominios',
      noDomain: 'Ninguno: es un slice de plataforma',
      deployments: 'Despliegues',
      noDeployment: 'Ninguno todavía',
      port: 'Puerto',
      inspector: 'Inspector',
      tags: 'Etiquetas',
      coDeployedWith: 'Desplegado junto a',
      stores: 'Stores que escribe',
      noStore: 'Ninguno',
      exposedAPIs: 'APIs que expone',
      dependantAPIs: 'APIs que consume',
      publishedEvents: 'Eventos que publica',
      subscriptions: 'Suscripciones',
      subscription: {
        event: 'Evento',
        mode: 'Modo',
        attempts: 'Intentos',
        dedupe: 'Deduplicación',
      },
      none: 'Ninguno',
      plane: 'Plano',
      planes: {
        control: 'Control',
        platform: 'Plataforma',
        tenant: 'Organización',
      },
      partitioning: 'Partición',
      partitionings: {
        single: 'Una base compartida',
        'per-organization': 'Una base por organización',
      },
      truth: 'Verdad',
      systemOfRecord: 'Registro original',
      projectionOf: 'Proyección de',
      writer: 'Único escritor',
      hosts: 'Dominios que aloja',
      noHosts: 'Ninguno: guarda registros que no son entidades',
      binding: 'Por qué comparten store',
      useCases: 'Casos de uso del dominio',
      package: 'Paquete',
      capability: 'Capacidad',
      store: 'Store',
      map: 'Mapa de stores por plano',
      mapDescription:
        'Los stores agrupados por plano, con el slice que escribe cada uno y la flecha de cada proyección.',
      mapLink: 'Ver el mapa',
      landscape: {
        title: 'Paisaje del sistema',
        description:
          'Del navegador a la base de datos: los orígenes, el edge, las apps de Next, cada servicio con su slice, los stores que escribe y el motor donde vive cada store.',
        link: 'Ver el paisaje del sistema',
        columns: {
          origin: 'Origen',
          edge: 'Edge',
          app: 'App de Next',
          service: 'Servicio · slice',
          store: 'Store',
          engine: 'Motor',
        },
        edge: 'Envoy',
        edgeNote: 'enruta cada origen a su app',
        realtime: 'flujo en vivo',
        nextOn: 'Next en',
        slice: 'slice',
        onBus: 'usa el bus',
        engines: {
          mongodb: 'MongoDB',
          postgres: 'PostgreSQL',
          redis: 'Redis',
          object: 'Almacén de objetos',
          bus: 'RabbitMQ',
        },
        engineNotes: {
          mongodb: 'tenant: una base por organización',
          postgres: 'configuración y diario de flujos',
          redis: 'sesiones',
          object: 'fs en el lab, Cloud Storage en la nube',
          bus: 'eventos entre slices',
        },
        tableTitle: 'Los mismos hechos, como tabla',
        port: 'Puerto',
        stores: 'Stores (motor)',
      },
    },
  },
};
