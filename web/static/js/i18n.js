/* Interface language. English text is the key; add a dictionary to add a language. */

const I18N = (() => {
  "use strict";

  const ES = {
    // Home
    "Scans": "Escaneos", "New scan": "Nuevo escaneo", "Settings": "Ajustes", "Find a scan": "Buscar un escaneo",
    "No scans yet": "Aún no hay escaneos", "No plan": "Sin plano", "No readings yet": "Sin lecturas aún",
    "Create one to see where your WiFi is strong and where it drops.": "Crea uno para ver dónde tu WiFi es fuerte y dónde se cae.",
    "No scan matches that name.": "Ningún escaneo coincide con ese nombre.",
    "Open scan": "Abrir escaneo", "Continue scan": "Continuar escaneo", "Add floor plan": "Agregar plano", "Delete": "Eliminar", "Delete {name}": "Eliminar {name}",
    "Average signal": "Señal promedio", "This scan has no floor plan yet": "Este escaneo aún no tiene plano",
    // New scan
    "All scans": "Escaneos", "Name your scan": "Ponle nombre a tu escaneo", "Use the place you are about to measure.": "Usa el lugar que vas a medir.",
    "Scan name": "Nombre del escaneo", "Home, second floor": "Casa, segundo piso", "Continue": "Continuar", "Change name": "Cambiar nombre",
    "Add the floor plan": "Agrega el plano", "You will take WiFi readings on top of it.": "Sobre él tomarás las lecturas de WiFi.",
    "Draw it": "Dibújalo", "Drag out rooms with real measurements and place your router.": "Arrastra para crear cuartos con medidas reales y coloca tu router.",
    "Upload an image": "Sube una imagen", "Use a photo, screenshot or drawing you already have. You can also drop it here.": "Usa una foto, captura o dibujo que ya tengas. También puedes soltarlo aquí.",
    "Enter a name to continue.": "Escribe un nombre para continuar.",
    // Scan
    "Floor plan": "Plano", "Edit floor plan": "Editar plano", "Draw another floor": "Dibujar otro piso", "Upload another floor": "Subir otro piso", "Upload a different image": "Subir otra imagen", "Use an image instead": "Usar una imagen",
    "Click on the floor plan to measure there.": "Haz clic sobre el plano para medir ahí.", "This floor is empty. Draw it first.": "Este piso está vacío. Dibújalo primero.", "Export image": "Exportar imagen", "Display": "Vista", "More": "Más",
    "Are you standing here?": "¿Estás parado aquí?", "Take this computer to the spot, then measure.": "Lleva esta computadora al punto y mide.",
    "Take this computer to the spot, then measure. Includes a speed test.": "Lleva esta computadora al punto y mide. Incluye prueba de velocidad.",
    "Measure here": "Medir aquí", "Cancel": "Cancelar", "Reading signal": "Leyendo señal", "Checking latency": "Midiendo latencia", "Testing speed": "Probando velocidad",
    "Stay at this spot until it finishes.": "No te muevas hasta que termine.",
    "Go to a spot with this computer, then click that spot on the plan": "Ve a un punto con esta computadora y haz clic en ese punto del plano",
    "No speed readings yet. Turn on the speed test": "Aún no hay lecturas de velocidad. Activa la prueba de velocidad",
    "These readings have no data for this view": "Estas lecturas no tienen datos para esta vista",
    "No data": "Sin datos", "No data for this yet.": "Aún no hay datos para esto.", "No band data yet": "Aún no hay datos de banda",
    "Your results appear here after the first reading.": "Tus resultados aparecerán aquí después de la primera lectura.",
    "From one reading": "De una lectura", "Average of {readings}": "Promedio de {readings}", "Select": "Seleccionar", "Done": "Listo",
    "Select all": "Seleccionar todo", "Select none": "Quitar selección", "Delete {readings}": "Eliminar {readings}",
    "Click another spot on the plan to add a reading. Five or more, spread out, give a reliable map.": "Haz clic en otro punto del plano para agregar una lectura. Cinco o más, bien repartidas, dan un mapa confiable.",
    "All readings": "Todas las lecturas", "Reading {i} of {n}": "Lectura {i} de {n}", "Previous reading": "Lectura anterior", "Next reading": "Lectura siguiente",
    "Connection": "Conexión", "Network": "Red", "Channel": "Canal", "Link rate": "Velocidad de enlace", "Hidden by macOS": "Oculta por macOS",
    "Delete this reading": "Eliminar esta lectura", "Speed test": "Prueba de velocidad", "Speed test server": "Servidor de prueba de velocidad",
    // Metrics
    "Signal strength": "Intensidad de señal", "Signal": "Señal", "Speed": "Velocidad", "Latency": "Latencia", "Packet loss": "Pérdida de paquetes",
    "WiFi band": "Banda WiFi", "Band": "Banda", "Jitter": "Jitter", "UDP loss": "Pérdida UDP",
    "How strongly WiFi reaches each spot. Closer to zero is stronger.": "Con qué fuerza llega el WiFi a cada punto. Más cerca de cero es más fuerte.",
    "How strongly WiFi reaches each spot.": "Con qué fuerza llega el WiFi a cada punto.",
    "How fast data moves between this computer and your speed test server.": "Qué tan rápido viajan los datos entre esta computadora y tu servidor de prueba.",
    "How long the router takes to answer. Lower is better for calls and games.": "Cuánto tarda el router en responder. Menos es mejor para llamadas y juegos.",
    "How much data never arrives. Anything above zero can cause stutter.": "Cuántos datos no llegan. Más de cero puede causar cortes.",
    "Which WiFi band this computer was using at each spot.": "Qué banda WiFi usaba esta computadora en cada punto.",
    "How much latency varies. Lower means steadier calls and video.": "Cuánto varía la latencia. Menos significa llamadas y video más estables.",
    "Data lost during the speed test’s streaming check.": "Datos perdidos en la parte de streaming de la prueba de velocidad.",
    "Weak": "Débil", "Fair": "Regular", "Good": "Buena", "Excellent": "Excelente", "Slow": "Lenta", "Fast": "Rápida", "Very fast": "Muy rápida", "Poor": "Mala",
    "Weakest spot": "Punto más débil", "Slowest spot": "Punto más lento", "Worst spot": "Peor punto",
    // Log
    "Log": "Registro", "Clear": "Limpiar", "Copy": "Copiar", "Show log": "Ver registro", "Log copied.": "Registro copiado.", "Nothing logged yet": "Sin actividad aún",
    // Editor
    "Draw floor plan": "Dibujar plano", "Undo": "Deshacer", "Save floor plan": "Guardar plano", "Drag to draw your first room": "Arrastra para dibujar tu primer cuarto",
    "Each square is 1 meter.": "Cada cuadro es 1 metro.", "Add to the plan": "Agregar al plano",
    "Room": "Cuarto", "Room {n}": "Cuarto {n}", "Router": "Router", "Mesh node": "Nodo mesh", "Repeater": "Repetidor", "Modem": "Módem",
    "Drag an item onto the grid, or click it and draw.": "Arrastra un elemento a la cuadrícula, o haz clic en él y dibuja.",
    "Wall": "Pared", "Door": "Puerta", "Window": "Ventana", "Open passage": "Paso abierto", "Redo": "Rehacer",
    "Drag on the grid to draw a room": "Arrastra en la cuadrícula para dibujar un cuarto", "Drag on the grid to draw a wall": "Arrastra en la cuadrícula para dibujar una pared",
    "Click a wall to place it": "Haz clic en una pared para colocarlo", "Click on the plan to place it": "Haz clic en el plano para colocarlo", "Drop it on a wall": "Suéltalo sobre una pared",
    "Doors, windows and passages go on a wall. Drop it on one.": "Las puertas, ventanas y pasos van en una pared. Suéltalo sobre una.",
    "Walls": "Paredes", "All": "Todas", "Top": "Arriba", "Right": "Der.", "Bottom": "Abajo", "Left": "Izq.", "Material": "Material",
    "Drywall": "Tablaroca", "Wood": "Madera", "Glass": "Vidrio", "Brick": "Ladrillo", "Cement block": "Block", "Concrete": "Concreto", "Metal": "Metal",
    "Blocks little WiFi": "Bloquea poco el WiFi", "Blocks some WiFi": "Bloquea algo el WiFi", "Blocks a lot of WiFi": "Bloquea mucho el WiFi", "Blocks most WiFi": "Bloquea casi todo el WiFi",
    "Selected wall": "Pared seleccionada", "Selected door": "Puerta seleccionada", "Selected window": "Ventana seleccionada", "Selected passage": "Paso seleccionado",
    "Delete wall": "Eliminar pared", "Delete door": "Eliminar puerta", "Delete window": "Eliminar ventana", "Delete passage": "Eliminar paso",
    "Turn 90°": "Girar 90°", "Switch hinge": "Cambiar bisagra", "Switch side": "Cambiar lado",
    "Floors": "Pisos", "Floor {n}": "Piso {n}", "{n} floors": "{n} pisos", "Basement": "Sótano", "Basement {n}": "Sótano {n}", "This floor": "Este piso",
    "Add a floor above": "Agregar piso arriba", "Add a floor below": "Agregar piso abajo", "Delete this floor": "Eliminar este piso", "Delete floor": "Eliminar piso",
    "Copy walls from {floor}": "Copiar paredes de {floor}", "Empty floor": "Piso vacío",
    "This floor has {readings}. They will be deleted when you save.": "Este piso tiene {readings}. Se eliminarán al guardar.", "You can undo this until you save.": "Puedes deshacerlo hasta que guardes.",
    "Image width in meters": "Ancho de la imagen en metros", "Set the real width so new rooms and the grid match the image.": "Pon el ancho real para que la cuadrícula y los cuartos nuevos coincidan con la imagen.", "Remove image": "Quitar imagen",
    "Zoom in": "Acercar", "Zoom out": "Alejar", "Center the plan": "Centrar el plano",
    "Selected room": "Cuarto seleccionado", "Selected device": "Dispositivo seleccionado", "Name": "Nombre", "Width (m)": "Ancho (m)", "Length (m)": "Largo (m)",
    "Delete room": "Eliminar cuarto", "Delete device": "Eliminar dispositivo", "Saving": "Guardando", "Not saved. {error}": "No se guardó. {error}",
    "Discard your changes?": "¿Descartar tus cambios?", "Discard changes": "Descartar cambios", "The changes to this floor plan have not been saved.": "Los cambios de este plano no se han guardado.",
    // Dialogs and messages
    "Delete “{name}”?": "¿Eliminar “{name}”?", "Delete scan": "Eliminar escaneo", "This can’t be undone.": "No se puede deshacer.",
    "Its floor plan and {readings} will be deleted. This can’t be undone.": "Se eliminarán su plano y {readings}. No se puede deshacer.",
    "Replace floor plan": "Reemplazar plano", "Replace floor plan?": "¿Reemplazar plano?", "What you drew on this floor will be deleted.": "Se eliminará lo que dibujaste en este piso.",
    "Your {readings} will keep their current positions, so they may not line up with a different plan.": "Tus {readings} conservarán su posición actual, así que podrían no coincidir con un plano distinto.",
    "Delete this reading?": "¿Eliminar esta lectura?", "Delete reading": "Eliminar lectura", "Delete {readings}?": "¿Eliminar {readings}?", "Deleted {readings}.": "Se eliminaron {readings}.",
    "Floor plan saved.": "Plano guardado.", "Saved {file} to your downloads.": "Se guardó {file} en tus descargas.",
    "Reading saved. Move to the next spot and click it on the plan.": "Lectura guardada. Ve al siguiente punto y haz clic en el plano.",
    "Wait for the current reading to finish.": "Espera a que termine la lectura actual.",
    "Enter a speed test server, or turn off the speed test.": "Escribe un servidor de prueba, o desactiva la prueba de velocidad.",
    "Couldn’t measure this spot. {error}": "No se pudo medir este punto. {error}", "The reading was not saved.": "La lectura no se guardó.",
    "Saved, but no signal was read. Check that WiFi is on and connected.": "Se guardó, pero no se leyó señal. Revisa que el WiFi esté encendido y conectado.",
    "Signal saved, but the speed test failed. Check the server address.": "Señal guardada, pero la prueba de velocidad falló. Revisa la dirección del servidor.",
    "The connection to the HeatMap Hero server was lost.": "Se perdió la conexión con el servidor de HeatMap Hero.",
    "The HeatMap Hero server is not responding. Check that it is still running in the terminal.": "El servidor de HeatMap Hero no responde. Revisa que siga corriendo en la terminal.",
    "“{file}” is not an image this browser can open. Use a PNG or JPG file.": "“{file}” no es una imagen que este navegador pueda abrir. Usa un archivo PNG o JPG.",
    "The server returned an error ({code}).": "El servidor devolvió un error ({code}).", "Scan not found.": "No se encontró el escaneo.",
    // Settings
    "Close": "Cerrar", "Appearance": "Apariencia", "Map": "Mapa", "Measuring": "Medición", "Export and data": "Exportar y datos",
    "Theme": "Tema", "Night": "Noche", "Light": "Claro", "Blueprint": "Blueprint", "Language": "Idioma",
    "Animations": "Animaciones", "Log bar": "Barra de registro", "Shows the technical log under the map. Click it to expand.": "Muestra el registro técnico bajo el mapa. Haz clic para expandirlo.",
    "When the app opens": "Al abrir la app", "Show all scans": "Ver todos los escaneos", "Open the last scan": "Abrir el último escaneo",
    "First view": "Vista inicial", "What the map shows when the app opens.": "Lo que muestra el mapa al abrir la app.",
    "Values on the map": "Valores en el mapa", "Room names": "Nombres de cuartos", "Routers and devices": "Routers y dispositivos",
    "Room names and devices appear on plans drawn here.": "Los nombres y dispositivos aparecen en planos dibujados aquí.",
    "Grid": "Cuadrícula", "One square is one meter. It gets finer as you zoom in.": "Un cuadro es un metro. Se hace más fina al acercarte.",
    "Scrolling": "Desplazamiento", "Moves the plan": "Mueve el plano", "Zooms": "Hace zoom", "Pinching, or holding Ctrl or ⌘ while scrolling, always zooms.": "Pellizcar, o desplazarte con Ctrl o ⌘, siempre hace zoom.",
    "Color strength": "Intensidad del color", "Marker size": "Tamaño de marcadores", "Small": "Chico", "Medium": "Mediano", "Large": "Grande",
    "Colors": "Colores", "Red to green": "Rojo a verde", "Color-blind safe": "Para daltonismo", "Colored area": "Área coloreada", "Whole plan": "Todo el plano", "Near readings": "Cerca de lecturas",
    "Near readings leaves unmeasured areas blank instead of estimating them.": "“Cerca de lecturas” deja en blanco lo que no mediste, en vez de estimarlo.",
    "Signal unit": "Unidad de señal", "Percent": "Porcentaje", "Signal ratings (dBm)": "Niveles de señal (dBm)", "Fair from": "Regular desde", "Good from": "Buena desde", "Excellent from": "Excelente desde",
    "Use values between −100 and −20, each higher than the last.": "Usa valores entre −100 y −20, cada uno mayor que el anterior.",
    "Ask before measuring": "Preguntar antes de medir", "When off, one click on the plan starts measuring.": "Si está apagado, un clic en el plano empieza a medir.",
    "Open each new reading": "Abrir cada lectura nueva", "Sound when finished": "Sonido al terminar", "Helps when you are not looking at the screen.": "Útil cuando no estás viendo la pantalla.",
    "Latency test": "Prueba de latencia", "Quick (5 pings)": "Rápida (5 pings)", "Normal (10 pings)": "Normal (10 pings)", "Thorough (20 pings)": "Completa (20 pings)",
    "Test speed with every reading": "Probar velocidad en cada lectura", "Run iperf3 -s on another computer on your network, then enter its address.": "Ejecuta iperf3 -s en otra computadora de tu red y escribe su dirección.",
    "Speed test length": "Duración de la prueba", "{n} seconds": "{n} segundos", "Runs twice: once for speed, once for data loss.": "Corre dos veces: una para velocidad y otra para pérdida de datos.",
    "WiFi adapter": "Adaptador WiFi", "Image style": "Estilo de imagen", "Light, good for printing": "Claro, ideal para imprimir", "Same as my theme": "Igual que mi tema",
    "Image size": "Tamaño de imagen", "Standard": "Normal", "Double": "Doble", "Title and scale": "Título y escala", "Scan files": "Archivos de escaneos",
    "Reset all settings": "Restablecer ajustes", "Reset all settings?": "¿Restablecer todos los ajustes?", "Your scans are not affected.": "Tus escaneos no se ven afectados.", "Reset settings": "Restablecer",
    "HeatMap Hero stopped responding. Close it and open it again.": "HeatMap Hero dejó de responder. Ciérralo y ábrelo otra vez.",
    // Versions, equipment and optimizing
    "Optimize": "Optimizar",
    "Estimate": "Estimado",
    "Show the signal expected from your walls and equipment": "Muestra la señal esperada según tus paredes y equipos",
    "{n} versions": "{n} versiones",
    "Save as new version": "Guardar como versión nueva",
    "Keep in this version": "Dejar en esta versión",
    "You changed the equipment. The {readings} here were taken with it as it was.": "Cambiaste los equipos. Aquí hay {readings} con los equipos como estaban antes.",
    "First choose what to do with the equipment you changed.": "Primero elige qué hacer con los equipos que cambiaste.",
    "Equipment updated.": "Equipos actualizados.",
    "Versions": "Versiones",
    "Version {n}": "Versión {n}",
    "Original": "Original",
    "New version": "Nueva versión",
    "Create version": "Crear versión",
    "Edit version": "Editar versión",
    "Save": "Guardar",
    "Edit name and description": "Editar nombre y descripción",
    "Delete this version": "Eliminar esta versión",
    "Delete version": "Eliminar versión",
    "Description": "Descripción",
    "What is different in this version": "Qué cambia en esta versión",
    "It has its own readings and equipment positions. The floor plan and points of interest are shared.": "Tiene sus propias lecturas y posiciones de equipos. El plano y los puntos de interés se comparten.",
    "Version created. Place the equipment like this, then measure to compare.": "Versión creada. Coloca los equipos así y mide para comparar.",
    "Its {readings} will be deleted. This can’t be undone.": "Se eliminará lo medido: {readings}. No se puede deshacer.",
    "Estimated {signal}": "Estimado: {signal}",
    "Estimated signal": "Señal estimada",
    "Estimated from your plan, not measured": "Estimado según tu plano, no medido",
    "Estimated from your plan. To measure, go to a spot and click it": "Estimado según tu plano. Para medir, ve a un punto y haz clic en él",
    "Proposal": "Propuesta",
    "Proposals": "Propuestas",
    "Save or close the proposal before measuring.": "Guarda o cierra la propuesta antes de medir.",
    "Click where you use WiFi the most": "Haz clic donde más usas el WiFi",
    "Click where it is on the plan": "Haz clic en el plano donde está",
    "Equipment": "Equipos",
    "Drag it on the map to move it.": "Arrástralo en el mapa para moverlo.",
    "Put your router where it is now. Drag it onto the plan, or click it and then click the plan.": "Pon tu router donde está ahora. Arrástralo al plano, o haz clic en él y luego en el plano.",
    "Keep it here": "Dejar aquí",
    "Wired": "Con cable",
    "Remove": "Quitar",
    "Too far from the router to help much": "Muy lejos del router para ayudar mucho",
    "Points of interest": "Puntos de interés",
    "Point of interest": "Punto de interés",
    "Point {n}": "Punto {n}",
    "Add a point": "Agregar un punto",
    "Very important": "Muy importante",
    "Where good WiFi matters most, like your desk or the TV.": "Donde más importa el buen WiFi, como tu escritorio o la tele.",
    "Find the best spots": "Buscar los mejores lugares",
    "Searching": "Buscando",
    "Best spots found": "Mejores lugares encontrados",
    "Optimized": "Optimizada",
    "As it is now": "Como está ahora",
    "Place your router first.": "Primero coloca tu router.",
    "Everything is set to stay where it is.": "Todo está marcado para quedarse donde está.",
    "Adjusted with {readings}.": "Ajustado con {readings}.",
    "Adjusted with {readings}. Usually within {n} dB.": "Ajustado con {readings}. Suele fallar por unos {n} dB.",
    "Uses typical values for each material. Readings taken with the router on the plan make it more precise.": "Usa valores típicos de cada material. Las lecturas tomadas con el router en el plano lo hacen más preciso.",
    "This plan has no walls drawn, so only distance counts. Draw them over it in Edit floor plan for a better result.": "Este plano no tiene paredes dibujadas, así que solo cuenta la distancia. Dibújalas encima en Editar plano para un mejor resultado.",
    "Estimated WiFi score, out of 100. Click one to see it on the map.": "Calificación estimada del WiFi, sobre 100. Haz clic en una para verla en el mapa.",
    "Your equipment is already in about the best place for this plan.": "Tus equipos ya están casi en el mejor lugar para este plano.",
    "Average {signal}, good in {percent} of the area": "Promedio {signal}, buena en {percent} del área",
    "{name}: {signal} (now {was})": "{name}: {signal} (ahora {was})",
    "to {place}": "a {place}",
    "A node is too far from the router to help much": "Un nodo está muy lejos del router para ayudar mucho",
    "One node would have a weak link to the router": "Un nodo quedaría con mala conexión al router",
    "Tips": "Consejos",
    "Ask an AI model": "Pregúntale a un modelo de IA",
    "Ask {name}": "Preguntar a {name}",
    "{name} is thinking": "{name} está pensando",
    "Suggested by {name}": "Sugerida por {name}",
    "Connect a model": "Conectar un modelo",
    "Claude or DeepSeek can take into account what you tell them, like where the cables are. You need your own API key.": "Claude o DeepSeek pueden tomar en cuenta lo que les cuentes, como dónde están los cables. Necesitas tu propia llave de API.",
    "What should it know about your place?": "¿Qué debe saber de tu lugar?",
    "The internet cable is by the living room window. Nothing in the kitchen.": "El cable de internet llega junto a la ventana de la sala. Nada en la cocina.",
    "Sends your plan, equipment, points and this note to {name}. Never your network name or readings. Uses your account’s credits.": "Envía a {name} tu plano, equipos, puntos y esta nota. Nunca el nombre de tu red ni tus lecturas. Usa los créditos de tu cuenta.",
    "The plan changed while the model was answering. Ask again.": "El plano cambió mientras el modelo respondía. Pregunta otra vez.",
    "The model’s answer could not be used. Try again.": "La respuesta del modelo no sirvió. Intenta otra vez.",
    "WiFi band to plan for": "Banda WiFi para optimizar",
    "The one your readings use": "La que usan tus lecturas",
    "Higher bands are faster but lose more signal through walls.": "Las bandas altas son más rápidas, pero pierden más señal en las paredes.",
    "Checking": "Revisando",
    "Connected with your key": "Conectado con tu llave",
    "Connected from this computer": "Conectado desde esta computadora",
    "Not connected": "Sin conectar",
    "Model": "Modelo",
    "Remove key": "Quitar llave",
    "API key": "Llave de API",
    "Connect": "Conectar",
    "Create a key at platform.claude.com, or sign in from the terminal with: ant auth login": "Crea una llave en platform.claude.com, o inicia sesión desde la terminal con: ant auth login",
    "Create a key at platform.deepseek.com": "Crea una llave en platform.deepseek.com",
    "The Claude library is not installed. In the terminal run: python3.14 -m pip install --break-system-packages anthropic": "Falta la librería de Claude. En la terminal ejecuta: python3.14 -m pip install --break-system-packages anthropic",
    "Claude is not connected. Add a key in Settings.": "Claude no está conectado. Agrega una llave en Ajustes.",
    "DeepSeek is not connected. Add a key in Settings.": "DeepSeek no está conectado. Agrega una llave en Ajustes.",
    "That does not look like an API key.": "Eso no parece una llave de API.",
    "Claude rejected the key. Check it in Settings.": "Claude rechazó la llave. Revísala en Ajustes.",
    "DeepSeek rejected the key. Check it in Settings.": "DeepSeek rechazó la llave. Revísala en Ajustes.",
    "This Claude key is not allowed to use that model.": "Esta llave de Claude no puede usar ese modelo.",
    "Claude does not offer that model to this account.": "Claude no ofrece ese modelo a esta cuenta.",
    "Claude is receiving too many requests. Try again in a minute.": "Claude está recibiendo demasiadas solicitudes. Intenta en un minuto.",
    "DeepSeek is receiving too many requests. Try again in a minute.": "DeepSeek está recibiendo demasiadas solicitudes. Intenta en un minuto.",
    "This Claude account has no credits left.": "Esta cuenta de Claude ya no tiene créditos.",
    "This DeepSeek account has no balance left.": "Esta cuenta de DeepSeek ya no tiene saldo.",
    "Could not reach Claude. Check your internet connection.": "No se pudo conectar con Claude. Revisa tu internet.",
    "Could not reach DeepSeek. Check your internet connection.": "No se pudo conectar con DeepSeek. Revisa tu internet.",
    "Claude declined this request.": "Claude rechazó esta solicitud.",
  };

  const DICTS = { es: ES };
  const missing = new Set();
  const nodes = [];       // static text found in the page, with its English original
  const attrs = [];

  function t(text, vars) {
    const dict = DICTS[Settings.get("lang")];
    let out = text;
    if (dict) { if (dict[text]) out = dict[text]; else missing.add(text); }
    return vars ? out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : out;
  }
  function readings(n) {
    if (Settings.get("lang") === "es") return `${n} ${n === 1 ? "lectura" : "lecturas"}`;
    return `${n} reading${n === 1 ? "" : "s"}`;
  }
  // Dates follow the chosen language; English keeps the browser's regional format.
  const locale = () => (Settings.get("lang") === "es" ? (/^es/.test(navigator.language) ? navigator.language : "es-MX") : (/^en/.test(navigator.language) ? undefined : "en-US"));

  function collect() {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const n = walk.currentNode, text = n.data.trim();
      if (text && /[A-Za-z]{2}/.test(text) && !n.parentElement.closest("script, style, [data-raw]")) nodes.push([n, text, n.data]);
    }
    document.querySelectorAll("[placeholder], [aria-label], [title]").forEach((e) => {
      ["placeholder", "aria-label", "title"].forEach((a) => { if (/[A-Za-z]{2}/.test(e.getAttribute(a) || "") && !e.closest("[data-raw]")) attrs.push([e, a, e.getAttribute(a)]); });
    });
  }
  function apply() {
    if (!nodes.length) collect();
    document.documentElement.lang = Settings.get("lang");
    nodes.forEach(([n, text, raw]) => { n.data = raw.replace(text, () => t(text)); });
    attrs.forEach(([e, a, text]) => e.setAttribute(a, t(text)));
  }

  return { t, readings, locale, apply, missing };
})();
const t = I18N.t;
