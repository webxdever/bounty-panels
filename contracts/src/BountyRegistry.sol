// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IBountyPanel {
    struct BountyRef { string network; string pallet; uint32 bountyId; string name; }
    function bountyRef() external view returns (BountyRef memory);
    function controller() external view returns (address);
}

/// @title BountyRegistry — the list of bounty panels
/// @notice Anyone may list a panel; listing proves nothing. Which panel is a bounty's official one, and who sits on
///         it, is said by the bounty's curators in the BountyDirectory on the bounty's own chain, which every app
///         reads. A panel's controller may delist it.
contract BountyRegistry {
    struct Entry {
        address panel;
        string network;
        string pallet;
        uint32 bountyId;
        string name;
        address listedBy;
        uint64 listedAt;
        bool delisted;
    }

    Entry[] private _entries;
    mapping(address => uint256) public indexOf; // panel → index+1

    event Listed(uint256 indexed index, address indexed panel, string network, uint32 bountyId);
    event Delisted(uint256 indexed index, address indexed panel);

    error AlreadyListed();
    error NotController();

    function list(address panel) external returns (uint256 i) {
        if (indexOf[panel] != 0) revert AlreadyListed();
        IBountyPanel.BountyRef memory r = IBountyPanel(panel).bountyRef();
        _entries.push(Entry(panel, r.network, r.pallet, r.bountyId, r.name, msg.sender, uint64(block.timestamp), false));
        i = _entries.length - 1;
        indexOf[panel] = i + 1;
        emit Listed(i, panel, r.network, r.bountyId);
    }

    function delist(address panel) external {
        uint256 i = indexOf[panel];
        if (i == 0) revert AlreadyListed();
        if (msg.sender != IBountyPanel(panel).controller()) revert NotController();
        _entries[i - 1].delisted = true;
        emit Delisted(i - 1, panel);
    }

    function entries() external view returns (Entry[] memory) { return _entries; }
}
