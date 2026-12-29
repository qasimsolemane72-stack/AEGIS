#![no_std]
#![no_main]

use esp_backtrace as _;
use esp_hal::{
    clock::CpuClock,
    delay::Delay,
    gpio::{Input, Pull},
    i2c::master::{Config as I2cConfig, I2c},
    main,
    time::Duration,
    timer::timg::TimerGroup,
};
use esp_println::println;
use sha2::{Digest, Sha256};

/// Microchip ATECC608B default 7-bit I2C address.
const ATECC608B_ADDR: u8 = 0x60;

/// Verified safe Rust payload injected by AEGIS hilWorker (must pass #![forbid(unsafe_code)] + Z3 unsat).
mod verified_payload {
    #![forbid(unsafe_code)]

    pub fn execute_boundary_vector(dest: &mut [u8], src: &[u8], len: usize) -> Result<usize, &'static str> {
        if len > dest.len() || len > src.len() {
            return Err("CWE-119 prevented: slice bounds exceeded");
        }
        dest[..len].copy_from_slice(&src[..len]);
        Ok(len)
    }
}

#[main]
fn main() -> ! {
    let config = esp_hal::Config::default().with_cpu_clock(CpuClock::_160MHz);
    let peripherals = esp_hal::init(config);
    let delay = Delay::new();

    // Configure 2-second Hardware Watchdog Timer (WDT) to trap infinite loops cleanly
    let timg0 = TimerGroup::new(peripherals.TIMG0);
    let mut wdt = timg0.wdt;
    wdt.set_timeout(esp_hal::timer::timg::MwdtStage::Stage0, Duration::from_secs(2));
    wdt.enable();

    // ESP32-C3 SuperMini onboard BOOT button (GPIO9, active-low) for human-in-the-loop sign-off
    let boot_btn = Input::new(peripherals.GPIO9, Pull::Up);

    // Optional Microchip ATECC608B I2C Secure Element on GPIO8 (SDA) / GPIO9 or GPIO4/GPIO5
    let mut i2c = I2c::new(peripherals.I2C0, I2cConfig::default())
        .with_sda(peripherals.GPIO4)
        .with_scl(peripherals.GPIO5);

    println!("AEGIS_HIL_BOOT target=esp32c3 arch=riscv32imc-unknown-none-elf wdt_ms=2000");

    let mut dest = [0u8; 64];
    let src = [0xA5u8; 64];

    // Execute boundary vectors while feeding the 2-second hardware watchdog
    let mut max_us: u64 = 0;
    let mut min_us: u64 = u64::MAX;

    for len in [8usize, 32, 64, 96] {
        wdt.feed();
        let t0 = esp_hal::time::Instant::now();
        let _ = verified_payload::execute_boundary_vector(&mut dest, &src, len);
        let elapsed_us = t0.elapsed().as_micros();
        if elapsed_us > max_us { max_us = elapsed_us; }
        if elapsed_us < min_us { min_us = elapsed_us; }
    }

    let jitter_us = max_us.saturating_sub(min_us);

    // Canonical SHA-256 measurement digest frame
    let mut hasher = Sha256::new();
    hasher.update(max_us.to_le_bytes());
    hasher.update(jitter_us.to_le_bytes());
    let digest = hasher.finalize();

    // Probe ATECC608B presence over I2C (wake/ping); wait briefly for physical BOOT press sign-off
    let mut atecc_buf = [0u8; 4];
    let atecc_present = i2c.read(ATECC608B_ADDR, &mut atecc_buf).is_ok();

    let mut physical_sign_off = false;
    for _ in 0..20 {
        wdt.feed();
        if boot_btn.is_low() {
            physical_sign_off = true;
            break;
        }
        delay.delay_millis(50);
    }

    println!(
        "AEGIS_HIL_RESULT max_us={} jitter_us={} timing_method=OBSERVED_HIGH_WATER_MARK atecc608b={} physical_sign_off={} digest_prefix={:02x}{:02x}{:02x}{:02x}",
        max_us,
        jitter_us,
        atecc_present,
        physical_sign_off,
        digest[0],
        digest[1],
        digest[2],
        digest[3]
    );

    loop {
        wdt.feed();
        delay.delay_millis(500);
    }
}
