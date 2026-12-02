# Nanit

Integra sus vigilabebés **Nanit** en Gladys: temperatura, humedad y luz del cuarto, detección de movimiento y de sonido, la luz nocturna y el modo reposo de la cámara. Funciona a través de la nube de Nanit, con la cuenta de su aplicación Nanit, como la integración Nanit de Home Assistant.

## Instalación

1. En Gladys, abra **Integraciones** y luego la tienda de integraciones externas.
2. Busque **Nanit** y pulse **Instalar**.
3. Espere a que arranque el contenedor: la integración aparece en la lista.

## Configuración

Nanit protege cada cuenta con un código de verificación enviado por SMS o correo. El inicio de sesión se hace en tres pasos, en la pestaña **Configuración** de la integración:

1. Introduzca el **correo** y la **contraseña** de su cuenta de la aplicación Nanit y **guarde**.
2. Pulse **Enviar un código de verificación**: Nanit le envía un código.
3. Escriba el código en **Validar el código de verificación** y confirme (los códigos caducan rápido: use el último recibido).

El estado se pone en verde e indica cuántas cámaras se han encontrado. La sesión se conserva y se renueva sola: reiniciar Gladys o la integración no pide un código nuevo. Si Nanit cierra la sesión (contraseña cambiada, sesión revocada), el estado lo indica: envíe y valide un código nuevo.

Cambiar el correo o la contraseña cierra la sesión.

## Dispositivos

Abra la pestaña **Descubrimiento**: cada cámara Nanit de la cuenta aparece como un dispositivo con el nombre del bebé. Añádala. Incluye:

| Función                       | Qué es                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------- |
| Temperatura (°C)              | Temperatura del cuarto, enviada por la cámara                                    |
| Humedad (%)                   | Humedad del cuarto, enviada por la cámara                                        |
| Luz (lux)                     | Nivel de luz del cuarto, leído cada 5 minutos                                    |
| Movimiento                    | 1 durante 5 minutos tras un movimiento señalado por Nanit                        |
| Sonido                        | 1 durante 5 minutos tras un sonido señalado por Nanit                            |
| Luz nocturna                  | Encendida/apagada, controlable                                                   |
| Brillo de la luz nocturna (%) | Controlable                                                                      |
| Cámara encendida              | 1 = despierta, 0 = en reposo (modo reposo de Nanit: sin vigilancia), controlable |

Los movimientos y sonidos vienen de los eventos de la nube de Nanit, leídos cada 30 segundos: cuente con hasta 30 segundos de retraso. La insignia del dispositivo indica **nube** mientras la cámara está disponible, y **no disponible** tras 2 minutos sin ella.

## Escenas y paneles

**Disparadores de escena**

- **Movimiento detectado por una cámara Nanit** y **Sonido detectado por una cámara Nanit**: filtre por una cámara (o deje vacío para todas). La variable `time` da la hora del evento (ISO).
- **Cámara Nanit en línea o sin conexión**: una cámara vuelve a estar disponible, o lleva 2 minutos sin conexión. Filtre por cámara y por el nuevo estado; la variable `state` vale `online` u `offline`.

**Acciones de escena**

- **Luz nocturna Nanit**: enciende la luz nocturna de una cámara (con un brillo opcional) o la apaga. Salidas: `night_light`, `brightness`.
- **Cámara Nanit encendida/apagada**: despierta la cámara o la pone en reposo. Salida: `camera_on`.
- **Leer los sensores Nanit**: pide a la cámara medidas recientes. Salidas: `temperature`, `humidity`, `light`, utilizables en las acciones siguientes (por ejemplo, un mensaje si el cuarto está demasiado caliente).

**Widget del panel**

- **Cuarto Nanit**: elija una cámara. Muestra la temperatura y la humedad en directo, el estado de la cámara (en línea, en reposo, sin conexión), la luz nocturna, el último movimiento y el último sonido, con dos botones: encender/apagar la luz nocturna y poner en reposo / despertar la cámara (con confirmación antes del reposo).

## Límites

- Solo nube: la integración necesita Internet y los servidores de Nanit. La conexión local a la cámara (puerto 442 de la cámara) aún no está soportada.
- Aún no soportado: el vídeo en directo y las capturas (la nube de Nanit no devuelve actualmente ninguna imagen fija), la Sound & Light Machine, los Care Logs.
- Nanit no publica una API oficial: la integración usa las mismas llamadas que la aplicación Nanit, que Nanit puede cambiar.

## Privacidad

Su correo, su contraseña y los tokens de sesión de Nanit se quedan en su Gladys; solo se envían a Nanit (`api.nanit.com`) y nunca se escriben en los registros.

## Ayuda

¿Una pregunta o un problema? Pregunte en el [foro de la comunidad Gladys](https://community.gladysassistant.com) o abra una issue en el [repositorio de GitHub](https://github.com/prohand/gladys-nanit/issues).
