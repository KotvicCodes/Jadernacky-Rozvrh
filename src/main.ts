import './style.css';
import { App } from './app';
import { showNews } from './news';

const root = document.querySelector<HTMLElement>('#app');
if (root) {
  new App(root);
  showNews();
}
