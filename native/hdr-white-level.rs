// Shared by the Windows FP16 screenshot and recorder helpers. This only reads
// the selected display; it never changes HDR, calibration or desktop settings.
use windows::Win32::Devices::Display::*;

#[derive(Clone, Debug)]
pub struct WhiteLevel {
    pub hdr_enabled: Option<bool>,
    pub sdr_white_nits: Option<f32>,
    pub multiplier: f32,
    source: &'static str,
    error: Option<String>,
}

impl WhiteLevel {
    pub fn neutral() -> Self {
        Self {
            hdr_enabled: None,
            sdr_white_nits: None,
            multiplier: 1.0,
            source: "not-requested",
            error: None,
        }
    }

    fn fallback(error: impl Into<String>) -> Self {
        Self {
            source: "fallback",
            error: Some(error.into()),
            ..Self::neutral()
        }
    }

    fn from_reading(hdr_enabled: bool, raw_white: Option<u32>, source: &'static str) -> Self {
        if !hdr_enabled {
            return Self {
                hdr_enabled: Some(false),
                source,
                ..Self::neutral()
            };
        }
        // DISPLAYCONFIG_SDR_WHITE_LEVEL: 1000 means 80 nits (scRGB 1.0).
        match raw_white.filter(|value| *value > 0) {
            Some(raw) => Self {
                hdr_enabled: Some(true),
                sdr_white_nits: Some(raw as f32 * 0.08),
                multiplier: raw as f32 / 1000.0,
                source,
                error: None,
            },
            None => Self {
                hdr_enabled: Some(true),
                ..Self::fallback("HDR display did not provide a valid SDR white level")
            },
        }
    }

    pub fn read(device_name: &str) -> Self {
        query(device_name).unwrap_or_else(Self::fallback)
    }

    pub fn diagnostics(&self) -> serde_json::Value {
        serde_json::json!({ "hdrEnabled": self.hdr_enabled, "sdrWhiteNits": self.sdr_white_nits,
            "whiteMultiplier": self.multiplier, "whiteLevelSource": self.source,
            "whiteLevelError": self.error })
    }
}

// Windows 11 SDK wingdi.h: the windows crate currently only exposes INFO v1.
// Keep this v2 ABI explicit so SDR/WCG auto color management is not read as HDR.
#[repr(C)]
#[derive(Default)]
struct AdvancedColorInfo2 {
    header: DISPLAYCONFIG_DEVICE_INFO_HEADER,
    flags: u32,
    color_encoding: u32,
    bits_per_color_channel: u32,
    active_color_mode: u32,
}

fn target_white(path: &DISPLAYCONFIG_PATH_INFO) -> Result<WhiteLevel, String> {
    let target_header = DISPLAYCONFIG_DEVICE_INFO_HEADER {
        adapterId: path.targetInfo.adapterId,
        id: path.targetInfo.id,
        ..Default::default()
    };
    let mut advanced2 = AdvancedColorInfo2 {
        header: DISPLAYCONFIG_DEVICE_INFO_HEADER {
            r#type: DISPLAYCONFIG_DEVICE_INFO_TYPE(15),
            size: std::mem::size_of::<AdvancedColorInfo2>() as u32,
            ..target_header
        },
        ..Default::default()
    };
    let result2 = unsafe { DisplayConfigGetDeviceInfo(&mut advanced2.header) };
    let (hdr_enabled, source) = if result2 == 0 {
        // DISPLAYCONFIG_ADVANCED_COLOR_MODE_HDR = 2; SDR = 0, WCG = 1.
        (advanced2.active_color_mode == 2, "display-config-v2")
    } else {
        let mut advanced = DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO {
            header: DISPLAYCONFIG_DEVICE_INFO_HEADER {
                r#type: DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO,
                size: std::mem::size_of::<DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO>() as u32,
                ..target_header
            },
            ..Default::default()
        };
        let result = unsafe { DisplayConfigGetDeviceInfo(&mut advanced.header) };
        if result != 0 {
            return Err(format!("HDR state query failed: {result}"));
        }
        (
            unsafe { advanced.Anonymous.value } & 2 != 0,
            "display-config-v1",
        )
    };
    if !hdr_enabled {
        return Ok(WhiteLevel::from_reading(false, None, source));
    }
    let mut white = DISPLAYCONFIG_SDR_WHITE_LEVEL {
        header: DISPLAYCONFIG_DEVICE_INFO_HEADER {
            r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SDR_WHITE_LEVEL,
            size: std::mem::size_of::<DISPLAYCONFIG_SDR_WHITE_LEVEL>() as u32,
            ..target_header
        },
        ..Default::default()
    };
    let result = unsafe { DisplayConfigGetDeviceInfo(&mut white.header) };
    if result != 0 {
        return Err(format!("SDR white level query failed: {result}"));
    }
    Ok(WhiteLevel::from_reading(
        true,
        Some(white.SDRWhiteLevel),
        source,
    ))
}

fn query(device_name: &str) -> Result<WhiteLevel, String> {
    for _ in 0..3 {
        let (mut path_count, mut mode_count) = (0, 0);
        let flags = QDC_ONLY_ACTIVE_PATHS | QDC_VIRTUAL_MODE_AWARE;
        unsafe { GetDisplayConfigBufferSizes(flags, &mut path_count, &mut mode_count) }
            .ok()
            .map_err(|error| error.to_string())?;
        let mut paths = vec![DISPLAYCONFIG_PATH_INFO::default(); path_count as usize];
        let mut modes = vec![DISPLAYCONFIG_MODE_INFO::default(); mode_count as usize];
        let result = unsafe {
            QueryDisplayConfig(
                flags,
                &mut path_count,
                paths.as_mut_ptr(),
                &mut mode_count,
                modes.as_mut_ptr(),
                None,
            )
        };
        if result == windows::Win32::Foundation::ERROR_INSUFFICIENT_BUFFER {
            continue;
        }
        result.ok().map_err(|error| error.to_string())?;
        let mut selected: Option<WhiteLevel> = None;
        for path in paths.iter().take(path_count as usize) {
            let mut source = DISPLAYCONFIG_SOURCE_DEVICE_NAME {
                header: DISPLAYCONFIG_DEVICE_INFO_HEADER {
                    r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,
                    size: std::mem::size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32,
                    adapterId: path.sourceInfo.adapterId,
                    id: path.sourceInfo.id,
                },
                ..Default::default()
            };
            if unsafe { DisplayConfigGetDeviceInfo(&mut source.header) } != 0 {
                continue;
            }
            let end = source
                .viewGdiDeviceName
                .iter()
                .position(|unit| *unit == 0)
                .unwrap_or(source.viewGdiDeviceName.len());
            if !String::from_utf16_lossy(&source.viewGdiDeviceName[..end])
                .eq_ignore_ascii_case(device_name)
            {
                continue;
            }
            let level = target_white(path)?;
            if let Some(previous) = &selected {
                // A cloned GDI source can have several targets. Never use a
                // different target's white level when their HDR settings differ.
                if previous.hdr_enabled != level.hdr_enabled
                    || previous.multiplier != level.multiplier
                {
                    return Err("Cloned display targets have different HDR white levels".into());
                }
            }
            selected = Some(level);
        }
        return selected
            .ok_or_else(|| "Captured display is not in the active display configuration".into());
    }
    Err("Display configuration changed repeatedly during the white level query".into())
}
