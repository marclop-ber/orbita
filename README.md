# órbita

**Tu música y tus videos, con sus portadas y letras.** En tu celular y tu computadora, sin cuentas, sin anuncios y sin suscripción. Todo se guarda en tu dispositivo.

## Cómo se ve

- **La portada manda**: la portada de lo que suena se ve en grande, y el fondo de toda la app se tiñe con ella, desenfocada.
- **Portadas automáticas**: si una canción no trae portada, Órbita la busca en internet (en el buscador público de Apple/iTunes) y de paso completa el álbum, el año y el género. Si la canción no está en el catálogo de Apple, usa el nombre del álbum que da LRCLIB y lo busca en la discografía del artista. Solo se envían el título y el artista. Se puede apagar en *Canciones* › «Portadas automáticas», o buscarla a mano con `···` › *Buscar portada en internet*.
- **Fotos de los artistas**: cada artista muestra la misma foto de perfil que tiene ahora en Spotify. Órbita busca su perfil en [MusicBrainz](https://musicbrainz.org) (base de datos libre de música) y le pide la foto a Spotify; si no la encuentra, usa el catálogo de Deezer. Solo se envía el nombre del artista. Se vuelve a revisar cada 12 horas, así que si el artista cambia su foto, en Órbita también cambia. Sin internet se usa la portada de su disco. En *Artistas*, al dejar el cursor sobre una burbuja, esta se desliza al primer lugar.
- **Eliminar artistas sin perder la canción**: en *Artistas* › «Elegir artistas» (o `···` en la página del artista, o clic derecho en su burbuja) eliminas al artista de verdad: deja de existir en Órbita, con su foto y sus discos, pero sus canciones se quedan sueltas en *Canciones*, *Videos* y tus listas. Un artista eliminado no vuelve solo: si después subes otra canción suya, Órbita te pregunta si lo vuelves a agregar o si la canción se queda suelta. En «Elegir artistas» también puedes marcarlo para que vuelva cuando quieras. También puedes eliminarlo junto con sus canciones. En *Discos*, «Elegir cuáles ver» oculta discos. «Seleccionar» en una lista de canciones permite borrarlas o añadirlas a una lista varias a la vez.
- **Letras**: botón *Letra* en «Sonando ahora» (o el ícono de nota en la barra). Si la letra tiene tiempos, se va resaltando la línea que suena y puedes tocar una línea para saltar ahí. Se toma, en este orden, de la letra guardada en el archivo, de un `.lrc` con el mismo nombre que la canción, de [LRCLIB](https://lrclib.net) (base de letras gratuita) o de la que pegues tú (`···` › *Editar letra*). Queda guardada para verla sin internet.
- **Álbumes y artistas ordenados solos**: cada canción va a su álbum y a su artista según sus etiquetas, la carpeta o, si no trae nada, la búsqueda en internet (que también pone el número de pista para que el álbum salga en orden). Las colaboraciones («feat.») quedan con el artista principal.
- **Tocadiscos**: en «Sonando ahora», la pestaña *Vinilo* pone la canción en un tocadiscos: el disco gira con la portada al centro y el brazo baja cuando suena y se levanta al pausar. Los discos de tu biblioteca son vinilos en su funda: asoman un poco y salen girando al pasar el mouse. **Cada vinilo tiene la personalidad de su álbum**: toma los colores de la portada y un estilo propio (de color, marmoleado, salpicado, partido en dos colores, con la portada impresa, humo, negro clásico o blanco), siempre el mismo para ese álbum. Los sencillos y EP giran a 45 rpm; los álbumes, a 33⅓.
- **Mini reproductor flotante (computadora)**: botón de ventanita en la barra de abajo. Abre una ventana pequeña que queda encima de todo, con la portada, la letra sincronizada y los controles. Tiene dos diseños (portada redonda con barra en arco, o tarjeta con panel de letra); se cambian con el botón ⇄. Funciona como ventana aparte en Chrome y Edge; en otros navegadores aparece flotando dentro de la página.
- **Modo oscuro y modo claro**: botón de sol / luna; se recuerda tu elección.
- **Carrusel de portadas** en el inicio (arrástralo o usa las flechas), discos que se inclinan con el mouse, artistas como esferas con su portada y videos en pantallas inclinadas.
## Qué hace

- **Sube música y videos**: MP3, M4A/AAC, FLAC, WAV, OGG/Opus, MP4, WEBM, MOV. Arrastra archivos o carpetas completas.
- **Lee las etiquetas**: título, artista, álbum, número de pista y portada. Si el archivo no trae artista, lo toma de la carpeta (`KATSEYE/Canción.mp3` → artista KATSEYE; `Artista/Álbum/Canción.mp3` también funciona).
- **Edita la información**: `···` › *Editar información y portada* para cambiar título, artista, álbum y poner una portada.
- **Suena en segundo plano**: con la pantalla apagada, en otra app o en otra pestaña, con controles en la pantalla de bloqueo, los auriculares y las teclas multimedia.
- **Videos musicales**: si subes `Artista - Canción.mp4` y ya tienes esa canción, el video se une a ella. En *Sonando ahora* cambias entre **Disco** y **Video**. También hay pantalla completa y video flotante. Además puedes usar `···` › *Añadir video* en cualquier canción.
- **Trae tus playlists** de otras apps (ver abajo). Las canciones que te falten quedan anotadas y se agregan solas cuando las subas.
- **Comparte playlists** entre tus dispositivos con un enlace, o expórtalas a `.m3u8` para otras apps.
- Aleatorio, repetir, cola «A continuación», Me gusta, búsqueda, y recuerda dónde te quedaste.

### ¿Cómo funciona el segundo plano?

El sonido siempre sale de un reproductor de audio. El video es solo imagen (sin sonido) y se mantiene sincronizado con ese audio. Cuando el celular o el navegador pausan los videos en segundo plano, la música sigue sonando, y al volver el video retoma en el segundo correcto.

> En iPhone y Android, abre Órbita desde la pantalla de inicio (instalada) para que el sistema la trate como app de música. No cierres la app o la pestaña; puedes bloquear el teléfono y cambiar de app.

## Traer playlists de otras apps

Ve a **Listas › Traer de otra app** (o arrastra el archivo a la ventana):

| Desde | Cómo |
| --- | --- |
| Spotify | Exporta la playlist a `.csv` (por ejemplo con Exportify) |
| Apple Music / iTunes | Archivo › Biblioteca › Exportar playlist (`.txt` o `.xml`; el `.xml` de la biblioteca trae todas tus playlists) |
| YouTube Music, Deezer, Tidal… | Un servicio de transferencia que exporte a `.csv` o `.txt` |
| VLC, Winamp, foobar2000, Musicolet, Poweramp, AIMP | Guarda la lista como `.m3u` / `.m3u8` / `.pls` / `.xspf` |
| Cualquier lugar | Pega la lista, una canción por línea: `Artista - Canción` |
| Otro dispositivo con Órbita | En la playlist: Compartir › Copiar enlace, y ábrelo en el otro dispositivo |

> Una playlist trae los nombres de las canciones, no los archivos de audio: Órbita las busca entre la música que ya subiste.

## Atajos de teclado

| Tecla | Acción |
| --- | --- |
| Espacio | Reproducir / pausar |
| ← / → | −5 s / +5 s |
| Shift + ← / → | Anterior / siguiente |
| V | Ver video / volver al disco |
| F | Pantalla completa (video) |
| P | Video flotante |
| S / R | Aleatorio / repetir |
| L | Me gusta |
| M | Silenciar |
| / | Buscar |

## Probarlo en tu computadora

```powershell
python -m http.server 8000
```

Y abre http://localhost:8000. También puedes abrir `index.html` con doble clic, pero así no funcionan la instalación como app ni el modo sin conexión.

## Publicarlo en GitHub Pages

1. Crea un repositorio en GitHub (por ejemplo `prisma`).
2. Sube estos archivos: en la web con **Add file › Upload files**, o con git:

   ```powershell
   git init
   git add .
   git commit -m "Órbita"
   git branch -M main
   git remote add origin https://github.com/TU-USUARIO/prisma.git
   git push -u origin main
   ```

3. Ve a **Settings › Pages**, elige **Deploy from a branch**, la rama `main` y la carpeta `/ (root)`.
4. Tu app quedará en `https://TU-USUARIO.github.io/prisma/`. En el celular ábrela y elige **Añadir a pantalla de inicio** / **Instalar app**.

> Sin sincronizar, cada dispositivo guarda su propia biblioteca. Para tener lo mismo en el celular y la compu, mira la sección siguiente.

## Sincronizar celular y computadora (Supabase)

Con esto, **todo lo que tengas en un dispositivo aparece en el otro**: canciones, videos, portadas, letras, listas, me gusta, tu resumen y tus ajustes (tema, ecualizador, transición, fondo). Lo que borres en uno se borra en el otro. Cada canción se baja y se guarda en el dispositivo, así que después suena **sin internet y con la pantalla bloqueada**.

Tus archivos van a un espacio **privado** de tu propio proyecto: solo tu sesión puede verlos.

### 1. Crea tu proyecto (5 minutos)

1. Entra a [supabase.com](https://supabase.com), crea una cuenta gratis y luego **New project** (ponle una contraseña de base de datos y guárdala; Órbita no la necesita). **También puedes usar un proyecto que ya tengas con otra app**: todo lo de Órbita se llama orbita… y no toca lo demás (el espacio gratis sí se comparte entre las dos).
2. Abre **SQL Editor › New query**, pega todo el contenido de [`supabase.sql`](supabase.sql) y pulsa **Run**. Debe decir *Success*.
3. Ve a **Project Settings › API** (o **Data API**) y copia:
   - **Project URL** (`https://xxxx.supabase.co`)
   - la clave **anon public** o **publishable** (empieza con `eyJ…` o `sb_publishable_…`).
   - ⚠️ **Nunca** uses la clave `service_role` / `secret`: esa da acceso a todo.
4. Pon esos dos datos en [`sync-config.js`](sync-config.js) (o pégalos en la ventana de la nube ☁️ dentro de la app).

### 2. Dirección de tu sitio

En **Authentication › URL Configuration**, agrega en **Redirect URLs** la dirección donde publicaste Órbita (por ejemplo `https://TU-USUARIO.github.io/orbita/`). Si el proyecto es solo para Órbita, ponla también como **Site URL**; si lo compartes con otra app, **no cambies el Site URL**.
### 3. Entra en tus dispositivos

1. En la compu, toca la **nube ☁️** de arriba, escribe tu correo y una contraseña y toca **Crear cuenta** (si Supabase te pide confirmar el correo, abre el enlace y luego toca **Entrar**). Si ya habías entrado antes con un enlace del correo, toca **Mándame un enlace**, ábrelo en el mismo navegador y en la ventana de la nube pon tu contraseña en **Contraseña para tus otros dispositivos**.
2. En el celular, abre tu Órbita publicada, toca la nube y entra con **el mismo correo y contraseña**. La sesión se queda guardada: no tienes que volver a entrar.
3. **Autorízate:** en el **SQL Editor** corre la línea que está al final de `supabase.sql` (quítale los `--` y pon tu correo):
   ```sql
   insert into public.orbita_members (user_id)
     select id from auth.users where email = 'TU_CORREO@ejemplo.com'
     on conflict do nothing;
   ```
   Solo las cuentas de esa lista pueden usar tu Órbita, aunque otras personas tengan cuenta en el proyecto por tu otra app. Si tu correo aún no tenía cuenta, primero entra una vez en Órbita (te llega el código) y luego corre la línea; después toca **Sincronizar ahora**.
4. Si el proyecto es **solo** para Órbita, además puedes desactivar **Allow new users to sign up** en **Authentication › Sign In / Providers**. Si lo compartes con otra app que necesita registros, déjalo como está: la lista de arriba ya protege tu espacio.

El puntito de la nube indica el estado: verde = sincronizado, rojo latiendo = subiendo o bajando, amarillo = sin internet o hubo un problema (lo vuelve a intentar solo).

### Límites del plan gratis

- Revisa los límites actuales en la página de precios de Supabase. Al momento de escribir esto eran unos **1 GB de archivos** (≈ 60 canciones con video, ≈ 200 solo audio), **5 GB de descarga al mes** y **50 MB por archivo**. Un video más grande que eso se queda solo en el dispositivo donde lo subiste (la app te avisa).
- Si el proyecto pasa una semana sin usarse, Supabase lo pausa; se reactiva desde su panel.
## (Opcional) Música incluida en el sitio

Las canciones que pongas en `music/` y describas en `music/library.json` aparecen en todos tus dispositivos sin que tengas que subirlas:

```json
[
  {
    "file": "music/mi-cancion.mp3",
    "title": "Mi canción",
    "artist": "Yo",
    "album": "Demos",
    "cover": "music/portada.jpg",
    "video": "music/mi-cancion.mp4"
  }
]
```

⚠️ Si el repositorio es público, **cualquiera puede descargar esos archivos**. Pon ahí solo música tuya o con licencia libre. GitHub no acepta archivos de más de 100 MB.

## Archivos

```
index.html            estructura
styles.css            diseño, modo claro y oscuro
app.js                biblioteca, reproductor, video sincronizado, playlists
sync-config.js        dirección y clave pública de tu Supabase (sincronización)
supabase.sql          tablas y espacio privado para pegar en Supabase
sw.js                 funciona sin conexión
manifest.webmanifest  instalación como app
icon.svg              ícono
music/library.json    música publicada con el sitio (opcional)
```

Es HTML, CSS y JavaScript puro: no hay que compilar nada. La única librería externa es la de Supabase, y solo se carga si activas la sincronización.
