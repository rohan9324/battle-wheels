import {
    Suspense,
    useEffect,
    useRef,
    useState,
} from "react";

import { Canvas } from "@react-three/fiber";
import { Sky } from "@react-three/drei";

import MultiplayerKart from "./vehicles/MultiplayerKart";
import MultiplayerWeaponSystem from "./weapons/MultiplayerWeaponSystem";

import { getWeaponById } from "./weapons/WeaponConfig";

import VillageMap from "./maps/VillageMap";
import DesertMap from "./maps/DesertMap";
import SnowMap from "./maps/SnowMap";

import {
    getArenaConfig,
    setActiveArena,
} from "./maps/ArenaConfig";

// ==========================================
// MULTIPLAYER CONFIGURATION
// ==========================================

const API_BASE_URL = "/backend/api";

const SYNC_INTERVAL = 250;

const PICKUP_DISTANCE = 2.2;

const MAP_COMPONENTS = {
    village: VillageMap,
    desert: DesertMap,
    snow: SnowMap,
};

const MAP_LIMITS = {
    village: 237,
    desert: 67,
    snow: 137,
};

const PANEL_STYLE = {
    position: "absolute",
    background: "#09090fdd",
    color: "#ffffff",
    padding: 20,
    borderRadius: 12,
};

const OVERLAY_STYLE = {
    position: "absolute",
    inset: 0,
    background: "#000000bb",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    color: "#ffffff",
    gap: 20,
};

// ==========================================
// BACKEND API
// ==========================================

async function gameApi(endpoint, payload, signal) {

    const response = await fetch(
        `${API_BASE_URL}/${endpoint}.php`,
        {
            method: "POST",

            headers: {
                "Content-Type": "application/json",
                Accept: "application/json",
            },

            body: JSON.stringify(payload),

            cache: "no-store",

            signal,
        }
    );

    const text = await response.text();

    let result;

    try {

        result = JSON.parse(text);

    } catch {

        throw new Error(
            `Invalid server response (${response.status}).`
        );
    }

    if (!response.ok || !result.success) {

        const error = new Error(
            result.error ||
            result.message ||
            "Server request failed."
        );

        error.status = response.status;

        throw error;
    }

    return result.data;
}

// ==========================================
// GET LOCAL PLAYER
// ==========================================

function getLocalPlayer(snapshot) {

    return snapshot?.players?.find(
        player =>
            Number(player.player_id) ===
            Number(snapshot.player_id)
    ) || null;
}

// ==========================================
// FIND NEAREST WEAPON BOX
// ==========================================

function findNearbyPickup(player, pickups) {

    if (!player || !Array.isArray(pickups)) {

        return null;
    }

    let nearest = null;

    let nearestDistance = PICKUP_DISTANCE;

    for (const pickup of pickups) {

        if (Number(pickup.is_active) !== 1) {

            continue;
        }

        const distance = Math.hypot(

            Number(player.position_x) -
            Number(pickup.position_x),

            Number(player.position_z) -
            Number(pickup.position_z)
        );

        if (distance <= nearestDistance) {

            nearest = pickup;

            nearestDistance = distance;
        }
    }

    return nearest;
}

// ==========================================
// MULTIPLAYER GAME WORLD
// ==========================================

function MultiplayerWorld({
    snapshot,
    movementRef,
    fireRequestRef,
    canDrive,
}) {

    const mapId = snapshot.match.map_id;

    const MapComponent =
        MAP_COMPONENTS[mapId] || VillageMap;

    const movementLimit =
        MAP_LIMITS[mapId] || 237;

    return (

        <Suspense fallback={null}>

            <MapComponent />

            {/* MULTIPLAYER KARTS */}

            {snapshot.players
                .filter(
                    player =>
                        player.connection_status ===
                        "connected"
                )
                .map(player => (

                    <MultiplayerKart

                        key={
                            `${player.player_id}-${player.life_id}`
                        }

                        player={player}

                        isLocal={
                            Number(player.player_id) ===
                            Number(snapshot.player_id)
                        }

                        movementRef={movementRef}

                        fireRequestRef={fireRequestRef}

                        canDrive={canDrive}

                        movementLimit={movementLimit}

                    />

                ))}

            {/* MYSTERY WEAPON BOXES */}

            {snapshot.weapon_pickups
                ?.filter(
                    box => Number(box.is_active) === 1
                )
                .map(box => (

                    <mesh

                        key={box.id}

                        position={[
                            Number(box.position_x),
                            0.8,
                            Number(box.position_z),
                        ]}

                        castShadow

                    >

                        <boxGeometry
                            args={[1.4, 1.4, 1.4]}
                        />

                        <meshStandardMaterial
                            color="#ffc340"
                            emissive="#ff9900"
                            emissiveIntensity={1.2}
                        />

                    </mesh>

                ))}

            {/* MULTIPLAYER PROJECTILES */}

            <MultiplayerWeaponSystem

                combatObjects={
                    snapshot.combat_objects || []
                }

            />

        </Suspense>
    );
}

// ==========================================
// MAIN MULTIPLAYER GAME
// ==========================================

export default function MultiplayerGame({
    session,
    onExit,
}) {

    const [snapshot, setSnapshot] =
        useState(null);

    const [connectionError, setConnectionError] =
        useState("");

    const [combatMessage, setCombatMessage] =
        useState("");

    const [countdown, setCountdown] =
        useState(0);

    const [remainingTime, setRemainingTime] =
        useState(null);

    const [respawnCountdown, setRespawnCountdown] =
        useState(0);

    const [leaving, setLeaving] =
        useState(false);

    // ======================================
    // GAME REFERENCES
    // ======================================

    const movementRef = useRef(null);

    const fireRequestRef = useRef(null);

    const snapshotRef = useRef(null);

    const sequenceRef = useRef(0);

    const fireSequenceRef = useRef(0);

    const eventCursorRef = useRef(0);

    const matchIdRef = useRef(null);

    const serverOffsetRef = useRef(0);

    const exitRef = useRef(false);

    const leavingRef = useRef(false);

    const pickupRetryRef = useRef(0);

    const respawnRetryRef = useRef(0);

    const messageTimerRef = useRef(null);

    const onExitRef = useRef(onExit);

    useEffect(() => {

        onExitRef.current = onExit;

    }, [onExit]);

    // ======================================
    // TEMPORARY COMBAT MESSAGE
    // ======================================

    function showCombatMessage(message) {

        clearTimeout(messageTimerRef.current);

        setCombatMessage(message);

        messageTimerRef.current = setTimeout(
            () => setCombatMessage(""),
            2500
        );
    }

    // ======================================
    // LIVE GAME SYNCHRONIZATION
    // ======================================

    useEffect(() => {

        if (!session?.session_token) {

            return;
        }

        let cancelled = false;

        let timer = null;

        let controller = null;

        exitRef.current = false;

        function isStopped() {

            return cancelled || exitRef.current;
        }

        // ==================================
        // SYNCHRONIZE GAME
        // ==================================

        async function synchronizeGame() {

            if (isStopped()) return;

            controller = new AbortController();

            const timeout = setTimeout(
                () => controller.abort(),
                15000
            );

            let movementError = "";

            try {

                const previous =
                    snapshotRef.current;

                const movement =
                    movementRef.current;

                const serverNow =
                    Date.now() +
                    serverOffsetRef.current;

                let currentPlayer =
                    getLocalPlayer(previous);

                const match = previous?.match;

                const matchPlaying =

                    match?.status === "playing" &&

                    serverNow >= Number(match.start_at) &&

                    (
                        match.ends_at == null ||

                        serverNow < Number(match.ends_at)
                    );

                // ==========================
                // ACTIVE MATCH
                // ==========================

                if (matchPlaying && currentPlayer) {

                    const basePayload = {

                        session_token:
                            session.session_token,

                        match_id:
                            Number(match.id),
                    };

                    // ======================
                    // PLAYER MOVEMENT
                    // ======================

                    let movementAccepted = false;

                    if (

                        currentPlayer.is_alive &&

                        movement &&

                        !movement.correction

                    ) {

                        sequenceRef.current += 1;

                        try {

                            const updated = await gameApi(

                                "update_player",

                                {
                                    ...basePayload,

                                    input_sequence:
                                        sequenceRef.current,

                                    position_x:
                                        Number(movement.position_x),

                                    position_z:
                                        Number(movement.position_z),

                                    rotation:
                                        Number(movement.rotation),

                                    speed:
                                        Number(movement.speed),
                                },

                                controller.signal
                            );

                            if (isStopped()) return;

                            if (updated.player) {

                                currentPlayer = {

                                    ...currentPlayer,

                                    ...updated.player,
                                };
                            }

                            movementAccepted =
                                updated.accepted === true;

                            if (

                                !movementAccepted &&

                                updated.player

                            ) {

                                movementRef.current = {

                                    correction: updated.player,
                                };
                            }

                        } catch (error) {

                            if (isStopped()) return;

                            movementError =
                                error.message;

                            movementRef.current = {

                                correction: currentPlayer,
                            };
                        }
                    }

                    // ======================
                    // WEAPON BOX COLLECTION
                    // ======================

                    if (

                        movementAccepted &&

                        currentPlayer.is_alive &&

                        Number(currentPlayer.ammo) <= 0 &&

                        !currentPlayer.is_firing &&

                        Date.now() >= pickupRetryRef.current

                    ) {

                        const pickup = findNearbyPickup(

                            currentPlayer,

                            previous.weapon_pickups
                        );

                        if (pickup) {

                            pickupRetryRef.current =
                                Date.now() + 500;

                            try {

                                const collected =
                                    await gameApi(

                                        "pickup_weapon",

                                        {
                                            ...basePayload,

                                            pickup_id:
                                                Number(pickup.id),
                                        },

                                        controller.signal
                                    );

                                if (isStopped()) return;

                                if (collected.player) {

                                    currentPlayer = {

                                        ...currentPlayer,

                                        ...collected.player,
                                    };
                                }

                                const weapon =
                                    getWeaponById(
                                        currentPlayer.weapon_id
                                    );

                                if (collected.collected) {

                                    showCombatMessage(

                                        `${weapon?.name || "Weapon"} collected!`
                                    );
                                }

                            } catch (error) {

                                if (isStopped()) return;

                                if (error.status !== 409) {

                                    showCombatMessage(
                                        error.message
                                    );
                                }
                            }
                        }
                    }

                    // ======================
                    // MULTIPLAYER FIRING
                    // ======================

                    const fireRequest =
                        fireRequestRef.current;

                    if (fireRequest) {

                        const requestValid =

                            currentPlayer.is_alive &&

                            Number(currentPlayer.ammo) > 0 &&

                            !currentPlayer.is_firing &&

                            currentPlayer.weapon_id ===
                                fireRequest.weapon_id &&

                            Number(currentPlayer.life_id) ===
                                Number(fireRequest.life_id) &&

                            Number(currentPlayer.player_id) ===
                                Number(fireRequest.player_id) &&

                            Date.now() -
                                fireRequest.requested_at < 2000;

                        if (!requestValid) {

                            fireRequestRef.current = null;

                        } else if (movementAccepted) {

                            fireRequestRef.current = null;

                            fireSequenceRef.current = Math.max(

                                fireSequenceRef.current + 1,

                                Date.now()
                            );

                            try {

                                const fired = await gameApi(

                                    "fire_weapon",

                                    {
                                        ...basePayload,

                                        fire_sequence:
                                            fireSequenceRef.current,

                                        life_id:
                                            Number(currentPlayer.life_id),
                                    },

                                    controller.signal
                                );

                                if (isStopped()) return;

                                if (fired.player) {

                                    currentPlayer = {

                                        ...currentPlayer,

                                        ...fired.player,
                                    };
                                }

                                if (fired.fired) {

                                    showCombatMessage(

                                        `${getWeaponById(fired.weapon_id)?.name || "Weapon"} fired!`
                                    );
                                }

                            } catch (error) {

                                if (isStopped()) return;

                                showCombatMessage(
                                    error.message
                                );
                            }
                        }
                    }

                    // ======================
                    // AUTOMATIC RESPAWN
                    // ======================

                    if (

                        !currentPlayer.is_alive &&

                        Number(currentPlayer.respawn_at) > 0 &&

                        Date.now() +
                            serverOffsetRef.current >=
                            Number(currentPlayer.respawn_at) &&

                        Date.now() >= respawnRetryRef.current

                    ) {

                        respawnRetryRef.current =
                            Date.now() + 1000;

                        movementRef.current = null;

                        fireRequestRef.current = null;

                        try {

                            await gameApi(

                                "respawn_player",

                                {
                                    ...basePayload,

                                    life_id:
                                        Number(currentPlayer.life_id),
                                },

                                controller.signal
                            );

                            if (isStopped()) return;

                            showCombatMessage(
                                "You are back in battle!"
                            );

                        } catch (error) {

                            if (isStopped()) return;

                            if (error.status !== 409) {

                                showCombatMessage(
                                    error.message
                                );
                            }
                        }
                    }
                }

                // ==========================
                // FETCH COMPLETE GAME STATE
                // ==========================

                const payload = {

                    session_token:
                        session.session_token,

                    last_event_id:
                        eventCursorRef.current,
                };

                if (matchIdRef.current !== null) {

                    payload.match_id =
                        matchIdRef.current;
                }

                const data = await gameApi(

                    "game_sync",

                    payload,

                    controller.signal
                );

                if (isStopped()) return;

                // ==========================
                // RETURN TO LOBBY
                // ==========================

                if (data.return_to_lobby) {

                    exitRef.current = true;

                    onExitRef.current(data.room);

                    return;
                }

                if (

                    !data.match ||

                    !Array.isArray(data.players)

                ) {

                    throw new Error(
                        "Invalid game state received."
                    );
                }

                // ==========================
                // HANDLE NEW MATCH
                // ==========================

                const receivedMatchId =
                    Number(data.match.id);

                const receivedPlayer =
                    getLocalPlayer(data);

                if (

                    matchIdRef.current !==
                    receivedMatchId

                ) {

                    setActiveArena(
                        data.match.map_id
                    );

                    movementRef.current = null;

                    fireRequestRef.current = null;

                    fireSequenceRef.current = 0;

                    pickupRetryRef.current = 0;

                    respawnRetryRef.current = 0;

                    sequenceRef.current =
                        Number(
                            receivedPlayer?.last_input_sequence
                        ) || 0;
                }

                // ==========================
                // HANDLE PLAYER LIFE CHANGE
                // ==========================

                const previousPlayer =
                    getLocalPlayer(previous);

                if (

                    previousPlayer &&

                    receivedPlayer &&

                    (
                        Number(previousPlayer.life_id) !==
                            Number(receivedPlayer.life_id) ||

                        Boolean(previousPlayer.is_alive) !==
                            Boolean(receivedPlayer.is_alive)
                    )

                ) {

                    movementRef.current = null;

                    fireRequestRef.current = null;
                }

                // ==========================
                // SAVE SERVER INFORMATION
                // ==========================

                matchIdRef.current =
                    receivedMatchId;

                eventCursorRef.current =
                    Number(data.last_event_id) || 0;

                serverOffsetRef.current =
                    Number(data.server_time) -
                    Date.now();

                snapshotRef.current = data;

                setSnapshot(data);

                setConnectionError(movementError);

                // ==========================
                // UPDATE INITIAL TIMER
                // ==========================

                const now =
                    Date.now() +
                    serverOffsetRef.current;

                setCountdown(

                    Math.max(

                        0,

                        Math.ceil(
                            (
                                Number(data.match.start_at) -
                                now
                            ) / 1000
                        )
                    )
                );

                setRemainingTime(

                    data.match.ends_at == null

                        ? null

                        : Math.max(

                            0,

                            Math.ceil(
                                (
                                    Number(data.match.ends_at) -
                                    now
                                ) / 1000
                            )
                        )
                );

            } catch (error) {

                if (!isStopped()) {

                    setConnectionError(

                        error.message ||

                        "Unable to synchronize game."
                    );
                }

            } finally {

                clearTimeout(timeout);

                if (!isStopped()) {

                    timer = setTimeout(

                        synchronizeGame,

                        SYNC_INTERVAL
                    );
                }
            }
        }

        synchronizeGame();

        // ==================================
        // CLEANUP
        // ==================================

        return () => {

            cancelled = true;

            clearTimeout(timer);

            clearTimeout(messageTimerRef.current);

            controller?.abort();
        };

    }, [session?.session_token]);

    // ======================================
    // MATCH TIMER AND RESPAWN TIMER
    // ======================================

    useEffect(() => {

        function updateTimer() {

            const current =
                snapshotRef.current;

            if (!current?.match) return;

            const now =
                Date.now() +
                serverOffsetRef.current;

            const player =
                getLocalPlayer(current);

            setCountdown(

                Math.max(

                    0,

                    Math.ceil(
                        (
                            Number(current.match.start_at) -
                            now
                        ) / 1000
                    )
                )
            );

            setRemainingTime(

                current.match.ends_at == null

                    ? null

                    : Math.max(

                        0,

                        Math.ceil(
                            (
                                Number(current.match.ends_at) -
                                now
                            ) / 1000
                        )
                    )
            );

            setRespawnCountdown(

                player && !player.is_alive

                    ? Math.max(

                        0,

                        Math.ceil(
                            (
                                Number(player.respawn_at) -
                                now
                            ) / 1000
                        )
                    )

                    : 0
            );
        }

        updateTimer();

        const timer = setInterval(
            updateTimer,
            200
        );

        return () => clearInterval(timer);

    }, []);

    // ======================================
    // EXIT MULTIPLAYER MATCH
    // ======================================

    async function leaveGame() {

        if (leavingRef.current) return;

        leavingRef.current = true;

        setLeaving(true);

        exitRef.current = true;

        movementRef.current = null;

        fireRequestRef.current = null;

        const controller =
            new AbortController();

        const timeout = setTimeout(

            () => controller.abort(),

            15000
        );

        try {

            await gameApi(

                "leave_room",

                {
                    session_token:
                        session.session_token,
                },

                controller.signal
            );

        } catch (error) {

            console.warn(
                "Unable to leave room:",
                error.message
            );

        } finally {

            clearTimeout(timeout);

            leavingRef.current = false;

            onExitRef.current(null);
        }
    }

    // ======================================
    // LOADING SCREEN
    // ======================================

    if (!snapshot?.match) {

        return (

            <div
                style={{
                    ...OVERLAY_STYLE,
                    position: "fixed",
                    background: "#09090f",
                    zIndex: 9999,
                }}
            >

                <h1>BATTLE WHEELS</h1>

                <h2>
                    Connecting to multiplayer arena...
                </h2>

                {connectionError && (

                    <p style={{ color: "#ff6464" }}>

                        {connectionError}

                    </p>

                )}

                <button
                    className="bw-secondary-btn"
                    onClick={leaveGame}
                    disabled={leaving}
                >

                    {leaving
                        ? "PLEASE WAIT..."
                        : "EXIT GAME"}

                </button>

            </div>
        );
    }

    // ======================================
    // GAME INFORMATION
    // ======================================

    const match = snapshot.match;

    const arenaConfig =
        getArenaConfig(match.map_id);

    const localPlayer =
        getLocalPlayer(snapshot);

    const equippedWeapon =
        getWeaponById(localPlayer?.weapon_id);

    const health =
        Number(localPlayer?.health ?? 100);

    const maxHealth =
        Number(localPlayer?.max_health) || 100;

    const healthPercentage =
        Math.max(

            0,

            Math.min(
                100,
                health / maxHealth * 100
            )
        );

    const canDrive =

        match.status === "playing" &&

        Boolean(localPlayer?.is_alive) &&

        countdown === 0 &&

        (
            remainingTime === null ||

            remainingTime > 0
        ) &&

        !connectionError &&

        !leaving;

    const formattedTime =

        remainingTime === null

            ? null

            : `${Math.floor(
                remainingTime / 60
            )}:${String(
                remainingTime % 60
            ).padStart(2, "0")}`;

    const fogColor =

        match.map_id === "desert"

            ? "#dfc9a5"

            : match.map_id === "snow"

                ? "#dce8f2"

                : "#c5d5df";

    const sortedPlayers = [

        ...snapshot.players,

    ].sort(

        (a, b) =>

            Number(b.score) -
            Number(a.score)
    );

    // ======================================
    // RENDER MULTIPLAYER ARENA
    // ======================================

    return (

        <div

            className="game-container"

            style={{
                position: "fixed",
                inset: 0,
                overflow: "hidden",
                background: "#09090f",
                zIndex: 9999,
            }}

        >

            {/* 3D GAME CANVAS */}

            <Canvas

                key={match.id}

                shadows

                dpr={[1, 1.5]}

                camera={{
                    position: [0, 4.5, 9],
                    fov: 65,
                    near: 0.1,
                    far: arenaConfig.cameraFar,
                }}

                gl={{
                    antialias: true,
                    powerPreference: "high-performance",
                }}

                style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                }}

            >

                <Sky
                    sunPosition={[100, 60, 100]}
                    turbidity={3}
                    rayleigh={2}
                />

                <ambientLight intensity={0.9} />

                <hemisphereLight
                    args={[
                        "#cce5ff",
                        "#6c7048",
                        1.2,
                    ]}
                />

                <directionalLight
                    position={[100, 150, 100]}
                    intensity={2.5}
                    castShadow
                />

                <fog
                    attach="fog"
                    args={[
                        fogColor,
                        arenaConfig.fogNear,
                        arenaConfig.fogFar,
                    ]}
                />

                <MultiplayerWorld

                    snapshot={snapshot}

                    movementRef={movementRef}

                    fireRequestRef={fireRequestRef}

                    canDrive={canDrive}

                />

            </Canvas>

            {/* GAME TITLE */}

            <div
                style={{
                    ...PANEL_STYLE,
                    top: 20,
                    left: 20,
                    pointerEvents: "none",
                }}
            >

                <h2>BATTLE WHEELS</h2>

                <p>PRIVATE MULTIPLAYER</p>

                <p>
                    Room: {session.room_code}
                </p>

                <p
                    style={{
                        color: connectionError
                            ? "#ff6464"
                            : "#65df55",
                    }}
                >

                    {connectionError

                        ? "CONNECTION ISSUE"

                        : "SERVER CONNECTED"}

                </p>

            </div>

            {/* MATCH TIMER */}

            <div
                style={{
                    ...PANEL_STYLE,
                    top: 20,
                    left: "50%",
                    transform: "translateX(-50%)",
                    color: "#ffc340",
                    fontSize: 24,
                    fontWeight: 800,
                    padding: "12px 25px",
                }}
            >

                {formattedTime !== null

                    ? formattedTime

                    : `TARGET: ${match.target_points} PTS`}

            </div>

            {/* PLAYER HEALTH AND SCORE */}

            <div
                style={{
                    ...PANEL_STYLE,
                    bottom: 25,
                    left: 25,
                    minWidth: 220,
                    pointerEvents: "none",
                }}
            >

                <h3>
                    {localPlayer?.player_name}
                </h3>

                <p>
                    Health: {health} / {maxHealth}
                </p>

                <div
                    style={{
                        height: 10,
                        background: "#343448",
                        borderRadius: 10,
                        overflow: "hidden",
                        margin: "10px 0",
                    }}
                >

                    <div
                        style={{
                            height: "100%",
                            width: `${healthPercentage}%`,
                            background:
                                healthPercentage > 30
                                    ? "#22c55e"
                                    : "#ef4444",
                            transition: "width 0.2s",
                        }}
                    />

                </div>

                <p>
                    Score: {localPlayer?.score ?? 0}
                </p>

                <p>
                    Kills: {localPlayer?.kills ?? 0}
                </p>

                <p>
                    Deaths: {localPlayer?.deaths ?? 0}
                </p>

                <small>
                    WASD / Arrow Keys — Drive
                </small>

                <br />

                <small>
                    SPACE — Fire
                </small>

            </div>

            {/* WEAPON HUD */}

            <div
                style={{
                    ...PANEL_STYLE,
                    bottom: 25,
                    right: 25,
                    minWidth: 220,
                    textAlign: "center",
                    border: "1px solid #ffc34055",
                    pointerEvents: "none",
                }}
            >

                <small
                    style={{
                        color: "#a0a0b5",
                        letterSpacing: 2,
                    }}
                >

                    EQUIPPED WEAPON

                </small>

                <h2
                    style={{
                        color:
                            equippedWeapon?.color ||
                            "#ffc340",
                        margin: "10px 0",
                    }}
                >

                    {equippedWeapon?.name ||
                        "NO WEAPON"}

                </h2>

                <h3>

                    AMMO: {localPlayer?.ammo ?? 0}

                </h3>

                <p
                    style={{
                        color: "#a0a0b5",
                        fontSize: 12,
                        marginTop: 10,
                    }}
                >

                    {equippedWeapon &&
                        Number(localPlayer?.ammo) > 0

                        ? "PRESS SPACE TO FIRE"

                        : "COLLECT A MYSTERY BOX"}

                </p>

            </div>

            {/* LIVE SCOREBOARD */}

            <div
                style={{
                    ...PANEL_STYLE,
                    top: 80,
                    right: 20,
                    minWidth: 220,
                    pointerEvents: "none",
                }}
            >

                <h3>LEADERBOARD</h3>

                {sortedPlayers.map((player, index) => (

                    <div

                        key={player.player_id}

                        style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 20,
                            marginTop: 12,
                            opacity:
                                player.connection_status ===
                                    "connected"
                                    ? 1
                                    : 0.5,
                        }}

                    >

                        <span>

                            {index + 1}.{" "}

                            {player.player_name}

                            {Number(player.player_id) ===
                                Number(snapshot.player_id)

                                ? " (You)"

                                : ""}

                        </span>

                        <strong
                            style={{
                                color: "#ffc340",
                            }}
                        >

                            {player.score}

                        </strong>

                    </div>

                ))}

            </div>

            {/* COMBAT NOTIFICATION */}

            {combatMessage && (

                <div
                    style={{
                        ...PANEL_STYLE,
                        top: 95,
                        left: "50%",
                        transform: "translateX(-50%)",
                        color: "#ffc340",
                        border: "1px solid #ffc34055",
                        fontWeight: 700,
                        pointerEvents: "none",
                    }}
                >

                    {combatMessage}

                </div>

            )}

            {/* MATCH COUNTDOWN */}

            {countdown > 0 &&
                match.status === "playing" && (

                    <div
                        style={{
                            ...OVERLAY_STYLE,
                            background: "#00000055",
                            pointerEvents: "none",
                        }}
                    >

                        <h2>GET READY</h2>

                        <h1
                            style={{
                                fontSize: 100,
                                color: "#ffc340",
                            }}
                        >

                            {countdown}

                        </h1>

                    </div>

                )}

            {/* PLAYER ELIMINATED */}

            {localPlayer &&
                !localPlayer.is_alive &&
                match.status === "playing" && (

                    <div
                        style={{
                            ...OVERLAY_STYLE,
                            background: "#00000088",
                            pointerEvents: "none",
                        }}
                    >

                        <h1
                            style={{
                                color: "#ff6464",
                            }}
                        >

                            ELIMINATED

                        </h1>

                        <h2>

                            {respawnCountdown > 0

                                ? `Respawning in ${respawnCountdown}`

                                : "Respawning..."}

                        </h2>

                    </div>

                )}

            {/* MATCH FINISHED */}

            {match.status === "finished" && (

                <div style={OVERLAY_STYLE}>

                    <h1
                        style={{
                            color: "#ffc340",
                        }}
                    >

                        MATCH FINISHED

                    </h1>

                    <h2>

                        Winner: {

                            snapshot.players.find(

                                player =>

                                    Number(player.player_id) ===

                                    Number(match.winner_player_id)

                            )?.player_name || "No winner"
                        }

                    </h2>

                    <div
                        style={{
                            background: "#15151f",
                            padding: 25,
                            borderRadius: 15,
                            minWidth: 300,
                        }}
                    >

                        <h3>FINAL SCOREBOARD</h3>

                        {sortedPlayers.map((player, index) => (

                            <div

                                key={player.player_id}

                                style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    gap: 30,
                                    padding: "12px 0",
                                    borderBottom:
                                        "1px solid #343448",
                                }}

                            >

                                <span>

                                    {index + 1}.{" "}

                                    {player.player_name}

                                </span>

                                <strong
                                    style={{
                                        color: "#ffc340",
                                    }}
                                >

                                    {player.score} PTS

                                </strong>

                            </div>

                        ))}

                    </div>

                    <button

                        className="bw-play-btn"

                        onClick={leaveGame}

                        disabled={leaving}

                    >

                        EXIT MATCH

                    </button>

                </div>

            )}

            {/* CONNECTION ERROR */}

            {connectionError && (

                <div
                    style={{
                        ...PANEL_STYLE,
                        bottom: 25,
                        left: "50%",
                        transform: "translateX(-50%)",
                        background: "#401515",
                    }}
                >

                    {connectionError}

                </div>

            )}

            {/* EXIT GAME */}

            <button

                className="bw-exit-game"

                onClick={leaveGame}

                disabled={leaving}

                style={{
                    position: "absolute",
                    top: 20,
                    right: 20,
                }}

            >

                {leaving

                    ? "PLEASE WAIT..."

                    : "EXIT GAME"}

            </button>

        </div>
    );
}