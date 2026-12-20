# Skriptorium (Fassung 1.0): Container-Image für den Einsatz auf der
# Synology NAS (Container Manager) oder jedem anderen Docker-Host.
# Keine Abhängigkeiten: Nur Node.js und die Dateien dieses Ordners;
# alle Daten liegen als JSON-Dateien im eingebundenen Ordner data/.
FROM node:22-alpine
WORKDIR /app
COPY package.json server.js pdf-mini.js ferien.js stundenplan24.js ./
COPY public ./public
# Im Container muss der Server auf allen Schnittstellen lauschen, damit das
# Port-Mapping der docker-compose.yml funktioniert (der Containerport bleibt
# stets 8080; der Server selbst bindet sich außerhalb von Docker an 127.0.0.1).
ENV PORT=8080 HOST=0.0.0.0
VOLUME /app/data
EXPOSE 8080
CMD ["node", "server.js"]
