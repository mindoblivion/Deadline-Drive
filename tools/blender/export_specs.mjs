globalThis.document={createElement:()=>({getContext:()=>null})};
const m = await import(new URL(process.argv[2], `file://${process.cwd()}/`).href);
const out={};
for (const [k,s] of Object.entries(m.VEHICLE_SPECS)) out[k]={name:s.name,wheelbase:s.wheelbase,trackWidth:s.trackWidth,wheelRadius:s.wheelRadius,wheelWidth:s.wheelWidth,rideHeight:s.rideHeight,bodyColor:s.bodyColor,accentColor:s.accentColor,rearDoorType:s.rearDoorType,enginePosition:s.enginePosition,chassisType:s.chassisType};
console.log(JSON.stringify(out,null,1));
