import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

import Kart from "./Kart";
import FollowCamera from "../camera/FollowCamera";
import useKeyboardControls from "../controls/KeyboardControls";

import { KARTS } from "../../config/KartConfig";
import { DRIVERS } from "../../config/DriverConfig";

import { getWeaponById } from "../weapons/WeaponConfig";

import {
    resolveKartMovement,
    isKartRotationBlocked,
    KART_COLLISION_CONFIG,
} from "../physics/KartCollision";

// ==========================================
// MULTIPLAYER KART SETTINGS
// ==========================================

const SETTINGS = {
    maxSpeed: 24,
    reverseSpeed: 8,
    acceleration: 14,
    braking: 24,
    friction: 5,
    steeringSpeed: 2.2,
};

// ==========================================
// MAIN MULTIPLAYER KART
// ==========================================

export default function MultiplayerKart({
    player,
    isLocal,
    movementRef,
    fireRequestRef,
    canDrive,
    movementLimit,
}) {

    const kartRef = useRef(null);

    const keys = useKeyboardControls();

    const speed = useRef(
        Number(player.speed) || 0
    );

    const heading = useRef(
        Number(player.rotation) || 0
    );

    const initialized = useRef(false);

    const previousFireInput = useRef(false);

    const initialPosition = useRef([
        Number(player.position_x) || 0,
        0,
        Number(player.position_z) || 0,
    ]);

    // ======================================
    // MULTIPLAYER WEAPON ENTITY
    // ======================================

    const weaponEntity = useRef({
        alive: true,
        weapon: null,
        ammo: 0,
        firing: false,
    });

    // ======================================
    // SELECT KART
    // ======================================

    const kart = KARTS.find(
        item => item.id === player.kart_id
    ) || KARTS[0];

    // ======================================
    // SELECT DRIVER
    // ======================================

    const driver = DRIVERS.find(
        item => item.id === player.driver_id
    ) || DRIVERS[0];

    // ======================================
    // MAIN FRAME UPDATE
    // ======================================

    useFrame((state, delta) => {

        const object = kartRef.current;

        if (!object) return;

        const dt = Math.min(delta, 0.05);

        const targetX =
            Number(player.position_x) || 0;

        const targetZ =
            Number(player.position_z) || 0;

        const targetRotation =
            Number(player.rotation) || 0;

        const isAlive =
            Number(player.is_alive) === 1;

        const isFiring =
            Number(player.is_firing) === 1;

        const currentAmmo =
            Number(player.ammo) || 0;

        // ==================================
        // SERVER WEAPON SYNCHRONIZATION
        // ==================================

        weaponEntity.current.alive = isAlive;

        weaponEntity.current.weapon =
            player.weapon_id
                ? getWeaponById(player.weapon_id)
                : null;

        weaponEntity.current.ammo =
            currentAmmo;

        weaponEntity.current.firing =
            isFiring;

        // ==================================
        // PLAYER VISIBILITY
        // ==================================

        object.visible = isAlive;

        // ==================================
        // INITIAL SPAWN POSITION
        // ==================================

        if (!initialized.current) {

            object.position.set(
                targetX,
                0,
                targetZ
            );

            heading.current = targetRotation;

            object.rotation.y = targetRotation;

            initialized.current = true;
        }

        // ==================================
        // REMOTE PLAYER SYNCHRONIZATION
        // ==================================

        if (!isLocal) {

            const smoothing =
                1 - Math.exp(-10 * dt);

            object.position.x =
                THREE.MathUtils.lerp(
                    object.position.x,
                    targetX,
                    smoothing
                );

            object.position.z =
                THREE.MathUtils.lerp(
                    object.position.z,
                    targetZ,
                    smoothing
                );

            const difference = Math.atan2(
                Math.sin(
                    targetRotation -
                    object.rotation.y
                ),
                Math.cos(
                    targetRotation -
                    object.rotation.y
                )
            );

            object.rotation.y +=
                difference * smoothing;

            // ==============================
            // REMOTE WHEEL ANIMATION
            // ==============================

            const remoteSpeed =
                Number(player.speed) || 0;

            object.children.forEach(child => {

                if (child.name === "kartWheel") {

                    child.rotation.x -=
                        (remoteSpeed / 0.48) * dt;
                }
            });

            return;
        }

        // ==================================
        // LOCAL PLAYER INPUT
        // ==================================

        const input = keys.current;

        const firePressed =
            Boolean(input.fire);

        const newFirePress =
            firePressed &&
            !previousFireInput.current;

        previousFireInput.current =
            firePressed;

        // ==================================
        // APPLY SERVER CORRECTION
        // ==================================

        if (movementRef.current?.correction) {

            const correction =
                movementRef.current.correction;

            object.position.set(
                Number(correction.position_x),
                0,
                Number(correction.position_z)
            );

            heading.current =
                Number(correction.rotation);

            object.rotation.y =
                heading.current;

            speed.current =
                Number(correction.speed) || 0;

            movementRef.current = null;
        }

        // ==================================
        // DISABLE MOVEMENT WHEN REQUIRED
        // ==================================

        if (!canDrive || !isAlive) {

            speed.current = 0;

            movementRef.current = null;

            if (fireRequestRef) {

                fireRequestRef.current = null;
            }

            return;
        }

        // ==================================
        // FORWARD MOVEMENT
        // ==================================

        if (input.forward && !input.backward) {

            speed.current +=
                (
                    speed.current < 0
                        ? SETTINGS.braking
                        : SETTINGS.acceleration
                ) * dt;

        // ==================================
        // REVERSE MOVEMENT
        // ==================================

        } else if (
            input.backward &&
            !input.forward
        ) {

            speed.current -=
                (
                    speed.current > 0
                        ? SETTINGS.braking
                        : SETTINGS.acceleration
                ) * dt;

        // ==================================
        // NATURAL FRICTION
        // ==================================

        } else {

            const friction =
                SETTINGS.friction * dt;

            if (speed.current > 0) {

                speed.current = Math.max(
                    0,
                    speed.current - friction
                );

            } else {

                speed.current = Math.min(
                    0,
                    speed.current + friction
                );
            }
        }

        // ==================================
        // SPEED LIMIT
        // ==================================

        speed.current = THREE.MathUtils.clamp(
            speed.current,
            -SETTINGS.reverseSpeed,
            SETTINGS.maxSpeed
        );

        // ==================================
        // STEERING
        // ==================================

        let steering = 0;

        if (input.left) steering += 1;

        if (input.right) steering -= 1;

        if (
            Math.abs(speed.current) > 0.1 &&
            steering !== 0
        ) {

            const nextHeading =
                heading.current +
                steering *
                SETTINGS.steeringSpeed *
                Math.min(
                    Math.abs(speed.current) / 5,
                    1
                ) *
                Math.sign(speed.current) *
                dt;

            const blocked =
                isKartRotationBlocked(
                    object.position.x,
                    object.position.z,
                    `multiplayer_${player.player_id}`,
                    nextHeading
                );

            if (!blocked) {

                heading.current = nextHeading;
            }
        }

        object.rotation.y = heading.current;

        // ==================================
        // MOVEMENT DIRECTION
        // ==================================

        const nextX =
            object.position.x -
            Math.sin(heading.current) *
            speed.current *
            dt;

        const nextZ =
            object.position.z -
            Math.cos(heading.current) *
            speed.current *
            dt;

        // ==================================
        // MAP COLLISION
        // ==================================

        const movement = resolveKartMovement(
            object.position.x,
            object.position.z,
            nextX,
            nextZ,
            KART_COLLISION_CONFIG.radius,
            `multiplayer_${player.player_id}`,
            heading.current
        );

        // ==================================
        // MAP BOUNDARY
        // ==================================

        object.position.x =
            THREE.MathUtils.clamp(
                movement.x,
                -movementLimit,
                movementLimit
            );

        object.position.z =
            THREE.MathUtils.clamp(
                movement.z,
                -movementLimit,
                movementLimit
            );

        object.position.y = 0;

        // ==================================
        // COLLISION SPEED REDUCTION
        // ==================================

        if (movement.collided) {

            speed.current *= 0.35;
        }

        // ==================================
        // POSITION FOR BACKEND API
        // ==================================

        movementRef.current = {

            position_x: object.position.x,

            position_z: object.position.z,

            rotation: heading.current,

            speed: speed.current,
        };

        // ==================================
        // MULTIPLAYER FIRE REQUEST
        // ==================================

        if (
            fireRequestRef &&
            newFirePress &&
            player.weapon_id &&
            currentAmmo > 0 &&
            !isFiring &&
            !fireRequestRef.current
        ) {

            fireRequestRef.current = {

                player_id:
                    Number(player.player_id),

                life_id:
                    Number(player.life_id),

                weapon_id:
                    player.weapon_id,

                requested_at:
                    Date.now(),
            };
        }

        // ==================================
        // LOCAL WHEEL ANIMATION
        // ==================================

        object.children.forEach(child => {

            if (child.name === "kartWheel") {

                child.rotation.x -=
                    (speed.current / 0.48) * dt;
            }
        });

    });

    // ======================================
    // RENDER MULTIPLAYER KART
    // ======================================

    return (

        <>

            <Kart

                ref={kartRef}

                position={initialPosition.current}

                color={kart.color}

                helmetColor={driver.helmetColor}

                suitColor={driver.suitColor}

                entity={weaponEntity.current}

                showWeapon={true}

                showShield={false}

            />

            {isLocal && (

                <FollowCamera
                    target={kartRef}
                />

            )}

        </>
    );
}