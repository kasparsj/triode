import type Triode from 'triode';
import type { TriodeOptions, TriodeSynthApi, TriodeTransformChain } from 'triode';
// @ts-expect-error Imperative scene types are available in the d8a4d2c archive.
import type { TriodeSceneApi } from 'triode';
// @ts-expect-error Imperative camera types are available in the d8a4d2c archive.
import type { TriodeCameraOptions } from 'triode';
// @ts-expect-error Imperative geometry types are available in the d8a4d2c archive.
import type { HydraGeometryApi } from 'triode';

type Declared<T> = keyof {
  [K in keyof T as string extends K ? never : K]: T[K];
};
type Absent<T extends never> = T;
type Retired =
  | 'scene' | 'stage' | 'shadowMap' | 'ortho' | 'perspective'
  | 'css2DElement' | 'css3DElement' | 'cssRenderers' | 'gm' | 'geom'
  | 'mt' | 'mat' | 'cmp' | 'compose' | 'material' | 'basic' | 'lambert'
  | 'phong' | 'texMat';

export type NoRetiredBindings = Absent<Extract<Retired,
  Declared<Triode> | Declared<TriodeSynthApi> | Declared<TriodeOptions> | Declared<TriodeTransformChain>>>;
