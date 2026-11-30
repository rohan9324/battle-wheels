import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

import { getWeaponById } from "./WeaponConfig";
import ProjectileModel from "./ProjectileModel";
import ProjectileTrail from "./ProjectileTrail";

const FORWARD = new THREE.Vector3(0, 0, -1);

// ==========================================
// MULTIPLAYER PROJECTILE
// ==========================================

function MultiplayerProjectile({ object }) {

    const projectileRef = useRef(null);

    const targetPosition = useRef(
        new THREE.Vector3()
    );

    const direction = useRef(
        new THREE.Vector3()
    );

    const initialized = useRef(false);

    const weapon = getWeaponById(
        object.weapon_id
    );

    useFrame((_, delta) => {

        const mesh = projectileRef.current;

        if (!mesh) return;

        targetPosition.current.set(
            Number(object.position_x),
            Number(object.position_y),
            Number(object.position_z)
        );

        direction.current.set(
            Number(object.direction_x),
            Number(object.direction_y),
            Number(object.direction_z)
        );

        if (!initialized.current) {

            mesh.position.copy(
                targetPosition.current
            );

            initialized.current = true;

        } else {

            mesh.position.lerp(
                targetPosition.current,
                1 - Math.exp(-18 * delta)
            );
        }

        if (direction.current.lengthSq() > 0) {

            direction.current.normalize();

            mesh.quaternion.setFromUnitVectors(
                FORWARD,
                direction.current
            );
        }
    });

    if (!weapon) return null;

    const hasTrail = [
        "rocket",
        "nuke",
        "plasma",
        "laser",
    ].includes(weapon.type);

    return (

        <group>

            <group
                ref={projectileRef}
                scale={weapon.projectileSize || 1}
                position={[
                    Number(object.position_x),
                    Number(object.position_y),
                    Number(object.position_z),
                ]}
            >

                <ProjectileModel
                    type={weapon.type}
                />

            </group>

            {hasTrail && (

                <ProjectileTrail
                    projectileRef={projectileRef}
                    type={weapon.type}
                />

            )}

        </group>
    );
}

// ==========================================
// MULTIPLAYER WEAPON SYSTEM
// ==========================================

export default function MultiplayerWeaponSystem({

    combatObjects = [],

}) {

    if (!Array.isArray(combatObjects)) {

        return null;
    }

    return (

        <group name="multiplayerWeaponSystem">

            {combatObjects
                .filter(
                    (object) =>
                        object.object_type === "projectile" &&
                        Number(object.is_active ?? 1) === 1
                )
                .map((object) => (

                    <MultiplayerProjectile
                        key={object.id}
                        object={object}
                    />

                ))}

        </group>
    );
}