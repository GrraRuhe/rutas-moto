// La tarea de GPS en segundo plano debe registrarse antes de montar la app.
import './src/nav';
import { registerRootComponent } from 'expo';

import App from './App';

registerRootComponent(App);
