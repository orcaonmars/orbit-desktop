import * as three from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

Object.assign(globalThis, { THREE: { ...three, OrbitControls } });
