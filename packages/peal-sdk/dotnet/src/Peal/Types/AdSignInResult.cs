using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A sign-in to an ad network, completed, and the ad accounts it reaches.
/// </summary>
[Serializable]
public record AdSignInResult : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The ad accounts the sign-in reaches. None is connected yet.
    /// </summary>
    [JsonPropertyName("accounts")]
    public IEnumerable<ReachableAdAccount> Accounts { get; set; } = new List<ReachableAdAccount>();

    /// <summary>
    /// The sign-in.
    /// </summary>
    [JsonPropertyName("connection")]
    public required AdConnection Connection { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
