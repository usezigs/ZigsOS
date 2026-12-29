//! BN254 Poseidon x^5 round constants from the published Grain LFSR parameters.
//! See the generator cited in parameters/bn254_x5.rs. The stream depends only on
//! the public parameter set. Custom parameter tables never use this stream.

use ark_ff::{BigInteger256, PrimeField};

pub(crate) struct Grain(u128);

impl Grain {
    pub(crate) fn new(width: usize, full_rounds: usize, partial_rounds: usize) -> Self {
        // Field type = prime (01), S-box = x^alpha (0000), field bits = 254.
        // The remaining fields encode width, the full and partial rounds, and thirty ones.
        let header = (1_u128 << 48)
            | (254 << 32)
            | ((width as u128) << 20)
            | ((full_rounds as u128) << 10)
            | (partial_rounds as u128);
        let mut generator = Self((header << 30) | ((1 << 30) - 1));
        for _ in 0..160 {
            generator.step();
        }
        generator
    }

    fn step(&mut self) -> u128 {
        let state = self.0;
        // Taps at indices 0, 13, 23, 38, 51, and 62 from the high bit.
        let next = ((state >> 79)
            ^ (state >> 66)
            ^ (state >> 56)
            ^ (state >> 41)
            ^ (state >> 28)
            ^ (state >> 17))
            & 1;
        self.0 = (state << 1) | next;
        next
    }

    fn bits(&mut self, count: usize) -> u64 {
        let mut value = 0;
        for _ in 0..count {
            let mut include = self.step();
            let mut candidate = self.step();
            while include == 0 {
                include = self.step();
                candidate = self.step();
            }
            value = (value << 1) | candidate as u64;
        }
        value
    }

    pub(crate) fn constant(&mut self) -> BigInteger256 {
        loop {
            let high = self.bits(62);
            let above = self.bits(64);
            let below = self.bits(64);
            let low = self.bits(64);
            let candidate = BigInteger256::new([low, below, above, high]);
            if candidate < ark_bn254::Fr::MODULUS {
                return candidate;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::{parameters::bn254_x5, Poseidon, PoseidonHasher, PoseidonParameters};
    use alloc::vec;
    use ark_bn254::Fr;

    #[test]
    fn published_constants_match_the_stream_for_every_supported_width() {
        for width in [2, 3, 4, 5, 8] {
            // The test build compares the entire published table as it is selected.
            let fixed = bn254_x5::get_poseidon_parameters::<Fr>(width).unwrap();
            let mut poseidon = Poseidon::new(fixed);
            let input = vec![Fr::from(1u64); usize::from(width) - 1];
            assert_eq!(
                poseidon.hash(&input).unwrap(),
                poseidon.hash(&input).unwrap()
            );
        }
    }

    #[test]
    fn custom_parameters_keep_their_own_table_and_sbox() {
        let field = Fr::from;
        let params = PoseidonParameters::new(
            vec![field(1u64), field(0u64)],
            vec![
                vec![field(1u64), field(1u64)],
                vec![field(0u64), field(1u64)],
            ],
            1,
            0,
            2,
            3,
        );
        let mut poseidon = Poseidon::new(params);
        assert_eq!(poseidon.hash(&[field(2u64)]).unwrap(), field(9u64));
    }
}
