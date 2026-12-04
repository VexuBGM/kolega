/**
 * Тестовете с jsdom чакат екрана до 30 s вместо стандартните 1 s на Testing Library.
 * При натоварена машина `findBy…` и `waitFor` падаха по време, а не по грешен резултат
 * (поука от #49, нестабилност #153).
 */
import { configure } from "@testing-library/react";

configure({ asyncUtilTimeout: 30_000 });
