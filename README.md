# Minitorneo de tenis de mesa

Aplicación web adaptable a móviles para organizar grupos, eliminatorias, árbitros y resultados. Requiere Node.js 20 o posterior y no necesita paquetes de terceros.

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
