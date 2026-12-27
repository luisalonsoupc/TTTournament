# Minitorneo de tenis de mesa

Aplicación web adaptable a móviles para organizar grupos, eliminatorias, árbitros y resultados. Requiere Node.js 20 o posterior y no necesita paquetes de terceros.

En torneos con grupos se configura el número total de clasificados a Open A; las plazas se asignan por posición y las plazas parciales entre grupos se comparan por promedio de sets ganados por partido. Si se activa Open B, participan allí todos los demás jugadores. Los partidos de cada grupo se ordenan procurando que nadie juegue dos partidos seguidos de su grupo. Al activar una sola mesa, los partidos de grupos se alternan por grupo en rotación, sin agruparlos por completo.

En la vista de lista se puede cambiar el orden arrastrando cada partido, o usando las flechas; en móviles se arrastra desde el asa. El orden se guarda para la lista de grupos, cada ronda de cada Open y cada liguilla por puestos, sin modificar las posiciones del cuadro. El orden manual sustituye al automático. Los árbitros de los nuevos partidos se reparten procurando equilibrar el total entre todos los jugadores, sin asignar a quienes disputan el partido y teniendo en cuenta las asignaciones ya guardadas. El botón «Editar árbitro» permite escoger manualmente a cualquier jugador que no dispute ese partido.

Al generar los Opens desde los grupos, los BYEs se asignan primero a los mejores clasificados de cada Open. Los demás se enfrentan procurando separar a los jugadores del mismo grupo y cruzar las posiciones más distantes (primeros contra últimos, segundos contra penúltimos, etc.). Para comparar jugadores de la misma posición entre grupos se utilizan los mismos criterios que para asignar las plazas de Open A. Si no es posible evitar todos los cruces de un mismo grupo, se muestra una advertencia.

Antes de anotar ningún resultado de eliminatorias o puestos, en cada Open se pueden intercambiar dos plazas de la primera ronda, incluidos los BYEs, tanto en la vista de lista como en la esquemática. El intercambio conserva los participantes y actualiza los pases directos y los avisos de cruces del mismo grupo.

Al crear el torneo se puede activar la disputa de puestos. Al terminar cada ronda, los jugadores eliminados en esa ronda tienen disponible una liguilla para ordenar sus puestos; al completar todos los partidos se muestra la clasificación final. Open A y Open B se clasifican por separado y el orden general coloca primero Open A.

Desde la gestión del torneo se puede cambiar su nombre, eliminarlo (con doble confirmación) y descargar una copia JSON completa. En la pantalla inicial o en «Crear torneo», «Recuperar torneo» carga esa copia como un torneo independiente, con un identificador nuevo y el resto de datos conservados, para continuar sin modificar el original.

Los resultados de grupo pueden editarse mientras no haya resultados de eliminatorias; se recalculan las clasificaciones y se vuelve a preguntar si se generan los cuadros. Si estos se generaron pero aún no se anotó ningún resultado de eliminatoria, se pueden deshacer para corregir los grupos. En cada cuadro de eliminatorias solo se puede editar el último nivel jugado; los niveles posteriores se reconstruyen con los nuevos ganadores. Si eso reinicia un Open B ya jugado, la aplicación pide confirmación.

Para borrar cualquier resultado anotado, pulsa «Editar resultado», deja vacíos todos los sets y guarda. Si existen cuadros, rondas o partidos por puestos dependientes, se avisa antes de eliminarlos también. Al borrar todos los resultados de eliminatorias y puestos, vuelve a estar disponible la opción de deshacer los cuadros y generar un nuevo sorteo.

Open A y Open B incluyen vista de lista y vista esquemática de árbol. El esquema muestra también todos los partidos futuros, con conexiones entre cada partido y el siguiente; los nombres que todavía no se conocen quedan en blanco. Se puede desplazar arrastrándolo con el ratón o con el dedo. Al guardar una copia, los navegadores compatibles abren un selector para elegir nombre y carpeta; en los demás se usa la descarga normal del navegador.

En cada fase se pueden imprimir los partidos pendientes o todos los partidos con sus resultados; los pendientes incluyen casillas para anotar los puntos de cada set posible. Elige la orientación vertical o apaisada junto a los botones antes de imprimir. La impresión completa de grupos muestra la clasificación y los partidos de cada grupo juntos, sin reflejar el orden de juego. En cada Open también se puede imprimir el cuadro esquemático con los resultados actuales. Los puntos de cada set aparecen alineados a la derecha de cada jugador. Los cuadros grandes se reparten en hojas solapadas adaptadas a la orientación elegida para conservar las conexiones y la legibilidad.

## Ejecutar localmente

```sh
npm start
```

Abre `http://localhost:3000`. Los datos se guardan en `data/tournaments.json` (o en la ruta indicada por `DATA_DIR`).

## Desplegar en Render

Sube el proyecto a un repositorio Git y crea un servicio web de Render desde ese repositorio. El archivo `render.yaml` configura Node y un disco persistente montado en `/var/data`, donde se guarda `tournaments.json`. El disco persistente de Render requiere un plan que lo admita; sin él, los datos del sistema de archivos local del servicio pueden perderse al reiniciar o desplegar.

## Ejecutar pruebas

```sh
npm test
```
