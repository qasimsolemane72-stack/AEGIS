# AEGIS Hardware-in-the-Loop Runner (`ESP32-C3` + `ATECC608B`)

Bare-metal `#![no_std]` Rust harness targeting `riscv32imc-unknown-none-elf` on an **ESP32-C3 SuperMini** (160 MHz RISC-V) with an optional **Microchip ATECC608B** I2C Secure Element.

## Requirements (Hardware Mode Only)
- `rustup target add riscv32imc-unknown-none-elf`
- `cargo install espflash` (or `probe-rs`)
- ESP32-C3 SuperMini connected over USB-C (`/dev/ttyACM0` on Linux, `/dev/cu.usbmodem*` on macOS)
- Optional ATECC608B wired to `SDA=GPIO4`, `SCL=GPIO5` (`0x60`)

## Build & Flash
```bash
cargo build --release
espflash flash --monitor target/riscv32imc-unknown-none-elf/release/aegis-hil-runner
```

## Safeguards
- **2-second Hardware Watchdog Timer (WDT)**: Infinite loops reset the MCU and surface `HIL_WATCHDOG_TIMEOUT` over SSE.
- **Human-in-the-Loop Sign-Off**: Physical `BOOT` button (`GPIO9`) gates hardware attestation sign-off.
- **Zero Impact on Software Mode**: Default AEGIS runs with `AEGIS_HIL_ENABLED=false` and falls back to `wcetEstimator.js` when no board is connected.
