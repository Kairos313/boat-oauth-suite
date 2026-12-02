import React from "react";
import { Composition } from "remotion";
import { FPS, V1, V2, V3, V4, V5, V6, V7 } from "./beats";
import { Flagship } from "./videos/V1Flagship";
import { XHook } from "./videos/V2Hook";
import { ChaosKillSwitch } from "./videos/V3Chaos";
import { ArchitectureTeardown } from "./videos/V4Arch";
import { VerticalReel } from "./videos/V5Reel";
import { RewindHook } from "./videos/V6RewindHook";
import { MultiverseHook } from "./videos/V7MultiverseHook";

export const Root: React.FC = () => (
  <>
    <Composition id={V1.id} component={Flagship} durationInFrames={V1.duration} fps={FPS} width={V1.width} height={V1.height} />
    <Composition id={V2.id} component={XHook} durationInFrames={V2.duration} fps={FPS} width={V2.width} height={V2.height} />
    <Composition id={V3.id} component={ChaosKillSwitch} durationInFrames={V3.duration} fps={FPS} width={V3.width} height={V3.height} />
    <Composition id={V4.id} component={ArchitectureTeardown} durationInFrames={V4.duration} fps={FPS} width={V4.width} height={V4.height} />
    <Composition id={V5.id} component={VerticalReel} durationInFrames={V5.duration} fps={FPS} width={V5.width} height={V5.height} />
    <Composition id={V6.id} component={RewindHook} durationInFrames={V6.duration} fps={FPS} width={V6.width} height={V6.height} />
    <Composition id={V7.id} component={MultiverseHook} durationInFrames={V7.duration} fps={FPS} width={V7.width} height={V7.height} />
  </>
);
