# Minitorneo de tenis de mesa

Aplicación web adaptable a móviles para organizar grupos, eliminatorias, árbitros y resultados. Requiere Node.js 20 o posterior y no necesita paquetes de terceros.

En torneos con grupos se configura el número total de clasificados al cuadro principal; las plazas se asignan por posición y las plazas parciales entre grupos se comparan por promedio de sets ganados por partido. Si hay consolación, participan todos los demás jugadores. Al activar una sola mesa, los partidos de grupos se alternan por grupo en rotación, sin agruparlos por completo.

Desde la gestión del torneo se puede descargar una copia JSON completa. En la pantalla «Crear torneo», «Recuperar torneo» carga esa copia como un torneo independiente para continuar sin modificar el original.

Los resultados de grupo pueden editarse mientras no haya resultados de eliminatorias; se recalculan las clasificaciones y se vuelve a preguntar si se generan los cuadros. Si estos se generaron pero aún no se anotó ningún resultado de eliminatoria, se pueden deshacer para corregir los grupos. En cada cuadro de eliminatorias solo se puede editar el último nivel jugado; los niveles posteriores se reconstruyen con los nuevos ganadores. Si eso reinicia un cuadro de consolación ya jugado, la aplicación pide confirmación.

Los cuadros de eliminatorias incluyen vista de lista y vista esquemática de árbol. El cuadro esquemático se puede desplazar arrastrándolo con el ratón o con el dedo.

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
