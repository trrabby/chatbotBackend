export { ConnectorRoutes } from "./connector.route";
export { ConnectorService, normaliseConnectorConfig, storedConnectorConfig, mapProduct } from "./connector.service";
export type { ConnectorConfig, ConnectorType } from "./connector.service";
export { generateRouteTemplate, normaliseCustomRoutes, MAX_CUSTOM_ROUTES } from "./connector.custom-routes";
export type { CustomConnectorRoute } from "./connector.custom-routes";
