import { createRoutesFromElements, useRoutes } from 'react-router-dom';
import { rememberRoutes } from './errorReporter.js';

/** `<Routes>` that also shows its table to the error reporter. During render on purpose: a page that crashes on its
 * first render is reported before any effect runs. */
export function AppRoutes({ children }) {
  const routes = createRoutesFromElements(children);
  rememberRoutes(routes);
  return useRoutes(routes);
}
